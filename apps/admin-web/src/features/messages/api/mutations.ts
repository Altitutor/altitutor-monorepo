'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { useToast } from '@altitutor/ui';
import { messagesKeys } from './queryKeys';
import { fetchContactMessagingAddresses, ensureConversationForContact } from './queries';
import {
  applyOptimisticUnread,
  markUnreadQueriesStale,
  restoreUnreadCache,
} from '../utils/unreadQueryCache';
import type { Database } from '@altitutor/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { outboundMessageDestination } from '../utils/messagingHandle';

export function useSendMessage() {
  const qc = useQueryClient();
  const user = useAuthStore(s => s.user);
  return useMutation({
    mutationFn: async (args: { 
      contactId?: string | null;
      conversationId?: string | null;
      groupChatId?: string | null;
      body: string;
      linkCopyBody?: string;
      selectedSenderId: string;
      destinationAddress?: string | null;
      resentFromMessageId?: string;
      scheduledAt?: string;
      scheduleRequestIds?: { message: string; linkCopy: string };
      onboarding?: { journeyId: string; purpose: 'registration_link' | 'ucat_link' | 'followup' };
      attachments?: Array<{
        storageUrl: string;
        filename: string;
        mimeType: string;
        sizeBytes: number;
      }>;
    }) => {
      const supabase = (getSupabaseClient() as SupabaseClient<Database>);
      if (args.scheduledAt && !(Date.parse(args.scheduledAt) > Date.now())) {
        throw new Error('Choose a future time to schedule this text.');
      }

      // Get staff ID
      const { data: staffRow } = await supabase
        .from('staff')
        .select('id')
        .eq('user_id', user?.id || '')
        .maybeSingle();

      const addresses = args.contactId && !args.groupChatId
        ? await fetchContactMessagingAddresses(args.contactId)
        : null;

      // Get selected sender details
      const { data: sender } = await supabase
        .from('owned_numbers')
        .select('id, phone_e164, alphanumeric_sender_id, sender_type, label, provider')
        .eq('id', args.selectedSenderId)
        .maybeSingle();

      if (!sender) {
        throw new Error('Selected sender not found');
      }

      if (args.destinationAddress && args.destinationAddress !== addresses?.phone
        && !(sender.provider === 'IMESSAGE' && args.destinationAddress === addresses?.email)) {
        throw new Error('Selected destination is not available for this contact and sender');
      }
      const toNumber = outboundMessageDestination({
        groupChatId: args.groupChatId,
        phone: addresses?.phone,
        email: addresses?.email,
        replyAddress: args.destinationAddress ?? addresses?.replyAddress,
        provider: sender.provider,
      });
      if (!toNumber) {
        if (addresses?.email && !addresses.phone && !args.groupChatId && sender.provider !== 'IMESSAGE') {
          throw new Error('This contact can only be reached by iMessage email. Select the iMessage number.');
        }
        throw new Error('Message destination not found');
      }

      if (args.groupChatId && sender.provider !== 'IMESSAGE') {
        throw new Error('Group chats require an iMessage sender');
      }

      const conversationId = args.conversationId
        ?? (args.contactId
          ? await ensureConversationForContact(args.contactId, args.selectedSenderId)
          : null);
      if (!conversationId) throw new Error('Conversation not found');

      // Determine from value based on sender type
      const fromValue = sender.sender_type === 'ALPHANUMERIC'
        ? sender.alphanumeric_sender_id
        : sender.phone_e164;
      
      if (!fromValue) {
        throw new Error('Sender has no valid from value');
      }

      const outboundMessage = {
        conversation_id: conversationId,
        direction: 'OUTBOUND',
        status: 'QUEUED',
        created_by_staff_id: staffRow?.id || null,
        from_number_e164: sender.sender_type === 'PHONE' ? sender.phone_e164 : null,
        to_number_e164: toNumber,
      } as const;
      const attachments = args.attachments?.map(att => ({
        storage_url: att.storageUrl,
        filename: att.filename,
        mime_type: att.mimeType,
        size_bytes: att.sizeBytes,
      })) ?? [];

      const scheduleAt = args.scheduledAt;
      if (scheduleAt) {
        const schedule = async (body: string, includeAttachments: boolean) => {
          const { data, error } = await supabase.rpc('create_scheduled_admin_text', {
            p_message_id: includeAttachments ? args.scheduleRequestIds?.message : args.scheduleRequestIds?.linkCopy,
            p_conversation_id: conversationId,
            p_body: body,
            p_from_number: outboundMessage.from_number_e164 ?? undefined,
            p_to_number: toNumber,
            p_scheduled_at: scheduleAt,
            ...(includeAttachments ? {
              p_attachments: attachments,
              p_resent_from_message_id: args.resentFromMessageId,
              p_onboarding_journey_id: args.onboarding?.journeyId,
              p_onboarding_purpose: args.onboarding?.purpose,
            } : {}),
          });
          if (error) throw error;
          return data;
        };
        const result = { messageId: await schedule(args.body, true), conversationId };
        if (!args.linkCopyBody) return result;
        try {
          await schedule(args.linkCopyBody, false);
          return result;
        } catch (error) {
          console.error('[useSendMessage] Could not schedule link copy', error);
          return { ...result, linkCopyFailed: true };
        }
      }

      const { data: created, error: insertErr } = await supabase
        .from('messages')
        .insert({
          ...outboundMessage,
          body: args.body,
          resent_from_message_id: args.resentFromMessageId ?? null,
          ...(args.onboarding ? { onboarding_journey_id: args.onboarding.journeyId, onboarding_purpose: args.onboarding.purpose } : {}),
        })
        .select('id')
        .single();
      if (insertErr) throw insertErr;
      if (staffRow?.id) {
        const { error: unassignError } = await supabase
          .from('conversations')
          .update({ assigned_staff_id: null })
          .eq('id', conversationId)
          .eq('assigned_staff_id', staffRow.id);
        // The message already exists. Assignment cleanup must not stop dispatch
        // or make the composer retry an already queued message.
        if (unassignError) console.warn('[useSendMessage] Could not clear assignment', unassignError);
      }

      // Create message_attachments records if attachments provided
      if (attachments.length > 0) {
        const attachmentInserts = attachments.map(att => ({ ...att, message_id: created.id }));

        const { error: attErr } = await supabase
          .from('message_attachments')
          .insert(attachmentInserts);

        if (attErr) {
          console.error('[useSendMessage] Failed to insert attachments', attErr);
          // Don't throw - message was created successfully, attachments are optional
        }
      }

      const dispatch = (messageId: string) => {
        // The send function records provider failures against the queued message.
        void supabase.functions.invoke('send-message', { body: { messageId } })
          .catch((error: unknown) => console.error('[send-message invoke] error', error));
      };
      dispatch(created.id);

      const result = { messageId: created.id, conversationId };
      if (!args.linkCopyBody) return result;

      try {
        const { data: copy, error } = await supabase
          .from('messages')
          .insert({ ...outboundMessage, body: args.linkCopyBody })
          .select('id')
          .single();
        if (error) throw error;
        dispatch(copy.id);
        return result;
      } catch (error) {
        // The original is already queued. Report the copy failure separately.
        console.error('[useSendMessage] Could not queue link copy', error);
        return { ...result, linkCopyFailed: true };
      }
    },
    onSuccess: (result, vars) => {
      // Invalidate messages for this contact (aggregated view)
      if (vars.contactId) {
        qc.invalidateQueries({ queryKey: messagesKeys.messagesForContactBase(vars.contactId) });
      }
      // Also invalidate the specific conversation's messages (for backward compatibility)
      qc.invalidateQueries({ queryKey: messagesKeys.messages(result.conversationId) });
      // Invalidate conversations list (both old and new aggregated)
      qc.invalidateQueries({ queryKey: messagesKeys.conversations() });
      qc.invalidateQueries({ queryKey: messagesKeys.conversationsByContactBase() });
      qc.invalidateQueries({ queryKey: messagesKeys.unreadCount() });
      qc.invalidateQueries({ queryKey: ['entity-communication', 'messages'] });
    },
  });
}


export function useCancelScheduledText() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId }: { messageId: string; conversationId: string; contactId?: string | null }) => {
      const supabase = getSupabaseClient();
      const { error, data } = await supabase.from('messages')
        .update({ status: 'CANCELED' })
        .eq('id', messageId)
        .eq('status', 'SCHEDULED')
        .select('id');
      if (error) throw error;
      if (!data.length) throw new Error('This text is no longer scheduled.');
    },
    onSettled: (_result, _error, { contactId, conversationId }) => {
      if (contactId) void qc.invalidateQueries({ queryKey: messagesKeys.messagesForContactBase(contactId) });
      void qc.invalidateQueries({ queryKey: messagesKeys.messages(conversationId) });
      void qc.invalidateQueries({ queryKey: messagesKeys.conversations() });
      void qc.invalidateQueries({ queryKey: messagesKeys.conversationsByContactBase() });
      void qc.invalidateQueries({ queryKey: ['entity-communication', 'messages'] });
    },
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  const user = useAuthStore(s => s.user);
  return useMutation({
    mutationFn: async (args: { contactId: string; lastMessageId: string }) => {
      const supabase = (getSupabaseClient() as SupabaseClient<Database>);
      // Use auth store user ID instead of calling auth.getUser() to avoid excessive auth requests
      const { data: staff } = await supabase
        .from('staff')
        .select('id')
        .eq('user_id', user?.id || '')
        .maybeSingle();
      if (!staff?.id) throw new Error('Staff record not found');

      const { data: conversations, error: conversationsError } = await supabase
        .from('conversations')
        .select('id')
        .eq('contact_id', args.contactId)
        .in('status', ['OPEN', 'SNOOZED']);
      if (conversationsError) throw conversationsError;

      if (conversations && conversations.length > 0) {
        const results = await Promise.all(
          conversations.map((conv) =>
            supabase
              .from('conversation_reads')
              .upsert({
                conversation_id: conv.id,
                staff_id: staff.id,
                last_read_message_id: args.lastMessageId,
                auto_read_message_id: null,
                last_read_at: new Date().toISOString(),
              }, { onConflict: 'conversation_id,staff_id' })
          )
        );
        const failed = results.find((result) => result.error);
        if (failed?.error) throw failed.error;
      }
      const { error: unassignError } = await supabase
        .from('conversations')
        .update({ assigned_staff_id: null })
        .eq('contact_id', args.contactId)
        .eq('assigned_staff_id', staff.id);
      if (unassignError) throw unassignError;
    },
    onMutate: (args) => applyOptimisticUnread(qc, { contactId: args.contactId }, false),
    onError: (_error, _args, snapshot) => restoreUnreadCache(qc, snapshot),
    onSettled: (_data, _error, _args, snapshot) => markUnreadQueriesStale(qc, snapshot),
  });
}

export function useMarkUnread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (conversationId: string) => {
      const supabase = (getSupabaseClient() as SupabaseClient<Database>);
      const { error } = await supabase
        .from('conversation_reads')
        .delete()
        .eq('conversation_id', conversationId);
      if (error) throw error;
    },
    onMutate: (conversationId) => applyOptimisticUnread(qc, { conversationId }, true),
    onError: (_error, _conversationId, snapshot) => restoreUnreadCache(qc, snapshot),
    onSettled: (_data, _error, _conversationId, snapshot) => markUnreadQueriesStale(qc, snapshot),
  });
}

export function useMarkContactUnread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (contactId: string) => {
      const supabase = getSupabaseClient() as SupabaseClient<Database>;
      const { data: conversations, error } = await supabase
        .from('conversations')
        .select('id')
        .eq('contact_id', contactId)
        .in('status', ['OPEN', 'SNOOZED']);
      if (error) throw error;
      const conversationIds = (conversations ?? []).map((conversation) => conversation.id);
      if (conversationIds.length === 0) return;
      const { error: deleteError } = await supabase
        .from('conversation_reads')
        .delete()
        .in('conversation_id', conversationIds);
      if (deleteError) throw deleteError;
    },
    onMutate: (contactId) => applyOptimisticUnread(qc, { contactId }, true),
    onError: (_error, _contactId, snapshot) => restoreUnreadCache(qc, snapshot),
    onSettled: (_data, _error, _contactId, snapshot) => markUnreadQueriesStale(qc, snapshot),
  });
}

class ConversationReadAssignmentError extends Error {
  constructor() {
    super('Only unread conversations can be assigned.');
  }
}

type AssignConversationsInput = {
  conversationIds: string[];
  displayedUnreadIds: string[];
  staffId: string | null;
};

export function useAssignConversations() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ conversationIds, displayedUnreadIds, staffId }: AssignConversationsInput) => {
      if (conversationIds.length === 0) return;
      const supabase = getSupabaseClient() as SupabaseClient<Database>;
      let targetIds = conversationIds;
      if (staffId !== null && conversationIds.length > 1) {
        const [unread, liveInbound] = await Promise.all([
          supabase.rpc('get_unread_message_conversation_ids', { p_conversation_ids: conversationIds }),
          supabase.from('conversations')
            .select('id, live:messages!messages_conversation_id_fkey!inner(id)')
            .in('id', conversationIds)
            .eq('live.direction', 'INBOUND')
            .eq('live.is_historical_import', false)
            .eq('live.is_reaction', false)
            .limit(1, { referencedTable: 'live' }),
        ]);
        if (unread.error) throw unread.error;
        if (liveInbound.error) throw liveInbound.error;
        const unreadIds = new Set(unread.data);
        const liveInboundIds = new Set(liveInbound.data.map(({ id }) => id));
        // Failed-message removal can expose historical traffic as unread in the
        // inbox. Only live inbound routes qualify under the assignment trigger.
        targetIds = conversationIds.filter(id => unreadIds.has(id) && liveInboundIds.has(id));
        const becameRead = displayedUnreadIds.some(id => liveInboundIds.has(id) && !unreadIds.has(id));
        if (targetIds.length === 0 || becameRead) {
          throw new ConversationReadAssignmentError();
        }
      }
      const { error } = await supabase
        .from('conversations')
        .update({ assigned_staff_id: staffId })
        .in('id', targetIds);
      if (error?.code === 'P0001' && error.message === 'only an unread conversation can be assigned') {
        throw new ConversationReadAssignmentError();
      }
      if (error) throw error;
    },
    retry: (failureCount, error) => failureCount === 0 && !(error instanceof ConversationReadAssignmentError),
    onError: (error, { staffId }) => {
      toast({
        title: staffId === null ? 'Could not unassign conversation' : 'Could not assign conversation',
        description: error.message,
        variant: 'destructive',
      });
    },
    onSettled: () => {
      return Promise.all([
        qc.invalidateQueries({ queryKey: messagesKeys.conversationsByContactBase() }),
        qc.invalidateQueries({ queryKey: messagesKeys.conversations() }),
        qc.invalidateQueries({ queryKey: messagesKeys.unreadCount() }),
      ]);
    },
  });
}

export function useMarkConversationRead() {
  const qc = useQueryClient();
  const user = useAuthStore(s => s.user);
  return useMutation({
    mutationFn: async (args: { conversationId: string; lastMessageId: string }) => {
      const supabase = getSupabaseClient() as SupabaseClient<Database>;
      const { data: staff } = await supabase
        .from('staff')
        .select('id')
        .eq('user_id', user?.id || '')
        .maybeSingle();
      if (!staff?.id) throw new Error('Staff record not found');

      const { error } = await supabase
        .from('conversation_reads')
        .upsert({
          conversation_id: args.conversationId,
          staff_id: staff.id,
          last_read_message_id: args.lastMessageId,
          auto_read_message_id: null,
          last_read_at: new Date().toISOString(),
        }, { onConflict: 'conversation_id,staff_id' });
      if (error) throw error;
      const { error: unassignError } = await supabase
        .from('conversations')
        .update({ assigned_staff_id: null })
        .eq('id', args.conversationId)
        .eq('assigned_staff_id', staff.id);
      if (unassignError) throw unassignError;
    },
    onMutate: (args) => applyOptimisticUnread(qc, { conversationId: args.conversationId }, false),
    onError: (_error, _args, snapshot) => restoreUnreadCache(qc, snapshot),
    onSettled: (_data, _error, _args, snapshot) => markUnreadQueriesStale(qc, snapshot),
  });
}

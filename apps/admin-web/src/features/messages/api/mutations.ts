'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { messagesKeys } from './queryKeys';
import { fetchContactMessagingAddresses, ensureConversationForContact } from './queries';
import {
  applyOptimisticUnread,
  markUnreadQueriesStale,
  restoreUnreadCache,
} from '../utils/unreadQueryCache';
import type { Database } from '@altitutor/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AgentDraftRecipient, AgentDraftSenderRoute } from '../agent-draft';
import { outboundMessageDestination } from '../utils/messagingHandle';

export interface SendMessageInput {
  contactId?: string | null;
  conversationId?: string | null;
  groupChatId?: string | null;
  body: string;
  linkCopyBody?: string;
  selectedSenderId: string;
  destinationAddress?: string | null;
  draftRecipient?: AgentDraftRecipient;
  draftSenderRoute?: AgentDraftSenderRoute;
  draftActor?: string;
  resentFromMessageId?: string;
  scheduledAt?: string;
  sendRequestIds?: { message: string; linkCopy: string };
  onboarding?: { journeyId: string; purpose: 'registration_link' | 'ucat_link' | 'followup' };
  attachments?: Array<{
    storageUrl: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }>;
}

function refreshSentMessages(qc: ReturnType<typeof useQueryClient>, conversationId: string, contactId?: string | null) {
  if (contactId) qc.invalidateQueries({ queryKey: messagesKeys.messagesForContactBase(contactId) });
  qc.invalidateQueries({ queryKey: messagesKeys.messages(conversationId) });
  qc.invalidateQueries({ queryKey: messagesKeys.conversations() });
  qc.invalidateQueries({ queryKey: messagesKeys.conversationsByContactBase() });
  qc.invalidateQueries({ queryKey: messagesKeys.unreadCount() });
  qc.invalidateQueries({ queryKey: ['entity-communication', 'messages'] });
}

type StopAgentDraftRetryInput = {
  actor: string;
  conversationId: string;
  requestIds: string[];
  contactId?: string | null;
};

export function useStopAgentDraftRetry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ actor, conversationId, requestIds }: StopAgentDraftRetryInput) => {
      const supabase = getSupabaseClient() as SupabaseClient<Database>;
      const { data, error } = await supabase.rpc('stop_admin_agent_text_retry', {
        p_actor: actor, p_conversation_id: conversationId, p_request_ids: requestIds,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (_saved, { conversationId, contactId }) => refreshSentMessages(qc, conversationId, contactId),
  });
}

class AgentDraftRecipientChangedError extends Error {
  constructor() {
    super('The recipient changed. Ask Alti Agent to prepare a fresh draft.');
  }
}

export function useSendMessage() {
  const qc = useQueryClient();
  const user = useAuthStore(s => s.user);
  return useMutation({
    mutationFn: async (args: SendMessageInput) => {
      const supabase = (getSupabaseClient() as SupabaseClient<Database>);
      if (args.draftActor && args.draftActor !== useAuthStore.getState().user?.id) {
        throw new Error('The signed-in operator changed. Ask Alti Agent to prepare a fresh draft.');
      }
      if (args.draftActor && !args.groupChatId && !args.destinationAddress) {
        throw new Error('Choose a current message destination.');
      }
      if (args.draftActor && !args.sendRequestIds) {
        throw new Error('The draft must have a saved send request.');
      }
      if (args.scheduledAt && !args.draftActor && !(Date.parse(args.scheduledAt) > Date.now())) {
        throw new Error('Choose a future time to schedule this text.');
      }

      // Get staff ID
      const { data: staffRow } = await supabase
        .from('staff')
        .select('id')
        .eq('user_id', user?.id || '')
        .maybeSingle();

      const draftActor = args.draftActor;
      const attachments = args.attachments?.map(att => ({
        storage_url: att.storageUrl,
        filename: att.filename,
        mime_type: att.mimeType,
        size_bytes: att.sizeBytes,
      })) ?? [];
      const queueDraft = async (body: string, primary: boolean, routing?: {
        conversationId: string; fromNumber: string | null;
      }) => {
        if (!draftActor) throw new Error('The draft operator is unavailable.');
        const conversationId = routing?.conversationId ?? args.conversationId;
        const { data, error } = await supabase.rpc('queue_admin_agent_draft_text', {
          p_recipient: args.draftRecipient ?? null,
          p_actor: draftActor,
          p_message: {
            body,
            sender_id: args.selectedSenderId,
            sender_route: args.draftSenderRoute ?? null,
            to_number_e164: args.groupChatId ?? args.destinationAddress ?? null,
            conversation_id: conversationId ?? null,
            from_number_e164: routing?.fromNumber ?? null,
            ...(primary && {
              resent_from_message_id: args.resentFromMessageId ?? null,
              ...(args.onboarding && { onboarding_journey_id: args.onboarding.journeyId, onboarding_purpose: args.onboarding.purpose }),
            }),
          },
          p_scheduled_at: args.scheduledAt,
          p_message_id: primary ? args.sendRequestIds?.message : args.sendRequestIds?.linkCopy,
          p_attachments: primary ? attachments : undefined,
          p_recover_only: !routing,
        });
        if (error?.code === 'PT409') throw new AgentDraftRecipientChangedError();
        if (error) throw error;
        return data;
      };
      const savedOriginal = draftActor ? await queueDraft(args.body, true) : null;
      const recoverReceipt = async (messageId: string, copyFailure?: { retryable: boolean }) => {
        const { data, error } = await supabase.from('messages').select('conversation_id,status').eq('id', messageId).single();
        const conversationId = data?.conversation_id ?? args.conversationId;
        if (!conversationId) throw error ?? new Error('The saved conversation could not be found.');
        return { messageId, conversationId, messageStatus: data?.status,
          ...(copyFailure ? { linkCopyFailed: true, linkCopyRetryable: copyFailure.retryable } : {}) };
      };
      const copyFailed = (messageId: string, error: unknown) => {
        console.error('[useSendMessage] Could not confirm link copy', error);
        return recoverReceipt(messageId, { retryable: !(error instanceof AgentDraftRecipientChangedError) });
      };
      let savedCopy: string | null = null;
      if (draftActor && args.linkCopyBody) {
        try {
          savedCopy = await queueDraft(args.linkCopyBody, false);
        } catch (error) {
          if (savedOriginal) return copyFailed(savedOriginal, error);
          throw error;
        }
      }
      if (savedOriginal && (!args.linkCopyBody || savedCopy)) return recoverReceipt(savedOriginal);
      if (draftActor && (!args.conversationId || !args.draftSenderRoute)) {
        if (savedOriginal) return recoverReceipt(savedOriginal, { retryable: false });
        throw new AgentDraftRecipientChangedError();
      }

      let addresses: Awaited<ReturnType<typeof fetchContactMessagingAddresses>> | null = null;
      try {
        if (args.contactId && !args.groupChatId) addresses = await fetchContactMessagingAddresses(args.contactId);
      } catch (error) {
        if (savedOriginal) return copyFailed(savedOriginal, error);
        throw error;
      }

      const { data: sender, error: senderError } = await supabase
        .from('owned_numbers')
        .select('id, phone_e164, alphanumeric_sender_id, sender_type, label, provider')
        .eq('id', args.selectedSenderId)
        .maybeSingle();
      if (senderError) {
        if (savedOriginal) return copyFailed(savedOriginal, senderError);
        throw senderError;
      }

      if (!sender) {
        if (savedOriginal) return recoverReceipt(savedOriginal, { retryable: false });
        throw new Error('Selected sender not found');
      }

      if (args.destinationAddress && args.destinationAddress !== addresses?.phone
        && !(sender.provider === 'IMESSAGE' && args.destinationAddress === addresses?.email)) {
        if (savedOriginal) return recoverReceipt(savedOriginal, { retryable: false });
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
        if (savedOriginal) return recoverReceipt(savedOriginal, { retryable: false });
        if (addresses?.email && !addresses.phone && !args.groupChatId && sender.provider !== 'IMESSAGE') {
          throw new Error('This contact can only be reached by iMessage email. Select the iMessage number.');
        }
        throw new Error('Message destination not found');
      }

      if (args.groupChatId && sender.provider !== 'IMESSAGE') {
        if (savedOriginal) return recoverReceipt(savedOriginal, { retryable: false });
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
        if (savedOriginal) return recoverReceipt(savedOriginal, { retryable: false });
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
      const message = {
        ...outboundMessage,
        body: args.body,
        resent_from_message_id: args.resentFromMessageId ?? null,
        ...(args.onboarding ? { onboarding_journey_id: args.onboarding.journeyId, onboarding_purpose: args.onboarding.purpose } : {}),
      };

      const scheduleAt = args.scheduledAt;
      if (scheduleAt) {
        const schedule = async (body: string, includeAttachments: boolean) => {
          if (draftActor) return (includeAttachments ? savedOriginal : savedCopy) ??
            queueDraft(body, includeAttachments, { conversationId, fromNumber: outboundMessage.from_number_e164 });
          const { data, error } = await supabase.rpc('create_scheduled_admin_text', {
            p_message_id: includeAttachments ? args.sendRequestIds?.message : args.sendRequestIds?.linkCopy,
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
          if (draftActor) return copyFailed(result.messageId, error);
          console.error('[useSendMessage] Could not schedule link copy', error);
          return { ...result, linkCopyFailed: true };
        }
      }

      const queue = async (body: string, primary: boolean) => {
        if (draftActor) return (primary ? savedOriginal : savedCopy) ??
          queueDraft(body, primary, { conversationId, fromNumber: outboundMessage.from_number_e164 });
        const { data, error } = await supabase.from('messages')
          .insert(primary ? { ...message, body } : { ...outboundMessage, body }).select('id').single();
        if (error) throw error;
        return data.id;
      };
      const messageId = await queue(args.body, true);
      if (staffRow?.id && !(draftActor && args.draftSenderRoute?.provider === 'TWILIO')) {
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
      if (!draftActor && attachments.length > 0) {
        const attachmentInserts = attachments.map(att => ({ ...att, message_id: messageId }));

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
      dispatch(messageId);

      const result = { messageId, conversationId };
      if (!args.linkCopyBody) return result;

      try {
        const copyId = await queue(args.linkCopyBody, false);
        dispatch(copyId);
        return result;
      } catch (error) {
        if (draftActor) return copyFailed(messageId, error);
        // The original is already queued. Report the copy failure separately.
        console.error('[useSendMessage] Could not queue link copy', error);
        return { ...result, linkCopyFailed: true };
      }
    },
    onSuccess: (result, vars) => refreshSentMessages(qc, result.conversationId, vars.contactId),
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
    onSettled: () => markUnreadQueriesStale(qc),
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
    onSettled: () => markUnreadQueriesStale(qc),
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
    onSettled: () => markUnreadQueriesStale(qc),
  });
}

export function useAssignConversations() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { conversationIds: string[]; staffId: string | null }) => {
      if (args.conversationIds.length === 0) return;
      const supabase = getSupabaseClient() as SupabaseClient<Database>;
      const { error } = await supabase
        .from('conversations')
        .update({ assigned_staff_id: args.staffId })
        .in('id', args.conversationIds);
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: messagesKeys.conversationsByContactBase() });
      qc.invalidateQueries({ queryKey: messagesKeys.conversations() });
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
    onSettled: () => markUnreadQueriesStale(qc),
  });
}

import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { outboundMessageDestination } from '@/features/messages/utils/messagingHandle';
import type { AgentDraftRecipient, AgentMessageDraft } from '@/features/messages/agent-draft';
import type { getAdminAiClient } from './settings';

type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;

export const draftMessageInput = z.strictObject({
  conversationId: z.guid(),
  body: z.string().trim().min(1).max(4000),
  senderId: z.guid().optional(),
  destinationAddress: z.string().trim().min(1).max(320).optional(),
});

export async function prepareMessageDraft(client: AdminClient, input: z.infer<typeof draftMessageInput>) {
  const { data: identity } = await client.auth.getClaims();
  const actor = identity?.claims.sub;
  if (!actor || identity.claims.client_id) return { error: 'Sign in to AdminWeb to draft a message.' };
  const { data: conversation, error } = await client.from('conversations')
    .select('id,contact_id,group_chat_id,is_group_chat,owned_number_id,status')
    .eq('id', input.conversationId).maybeSingle();
  if (error || !conversation || !['OPEN', 'SNOOZED'].includes(conversation.status)) {
    return { error: 'The conversation is unavailable. Resolve the current conversation in Messages.' };
  }
  const senderId = input.senderId ?? conversation.owned_number_id;
  let conversationId = conversation.id;
  const { data: sender } = await client.from('owned_numbers').select('id,provider,sender_type,phone_e164,alphanumeric_sender_id').eq('id', senderId).maybeSingle();
  const from = sender?.sender_type === 'ALPHANUMERIC' ? sender.alphanumeric_sender_id : sender?.phone_e164;
  if (!from || (sender?.provider !== 'IMESSAGE' && sender?.provider !== 'TWILIO')) {
    return { error: 'Choose a permitted sender for this conversation.' };
  }
  let destinationAddress = null;
  let recipient: AgentDraftRecipient | null = null;
  const contactId = conversation.is_group_chat ? null : conversation.contact_id;
  if (conversation.is_group_chat) {
    if (!conversation.group_chat_id || input.destinationAddress || senderId !== conversation.owned_number_id || sender.provider !== 'IMESSAGE') {
      return { error: 'Use the established sender and destination for the group conversation.' };
    }
  } else {
    if (!contactId) return { error: 'The conversation has no verified recipient.' };
    if (senderId !== conversation.owned_number_id) {
      const { data: alternatives, error: lookupError } = await client.from('conversations').select('id')
        .eq('contact_id', contactId).eq('owned_number_id', senderId).eq('is_group_chat', false)
        .in('status', ['OPEN', 'SNOOZED']).limit(2);
      if (lookupError || alternatives?.length !== 1) {
        return { error: 'Resolve the current conversation for this sender in Messages.' };
      }
      conversationId = alternatives[0].id;
    }
    const { data: contact } = await client.from('contacts')
      .select('id,student_id,parent_id,staff_id,phone_e164,email').eq('id', contactId).is('retired_at', null).eq('is_opted_out', false).maybeSingle();
    if (!contact) return { error: 'The recipient is unavailable for messaging. Review the contact in Messages.' };
    recipient = {
      contactId: contact.id, studentId: contact.student_id, parentId: contact.parent_id, staffId: contact.staff_id,
    };
    const phone = contact.phone_e164?.trim() || null;
    const email = sender.provider === 'IMESSAGE' ? contact.email?.trim().toLowerCase() || null : null;
    if (phone && email && !input.destinationAddress) {
      return { error: 'Confirm the phone number or Apple ID for this iMessage conversation.', destinations: [phone, email] };
    }
    const requested = input.destinationAddress?.toLowerCase();
    destinationAddress = outboundMessageDestination({ phone, email, provider: sender.provider, replyAddress: requested });
    if (!destinationAddress || (requested && destinationAddress.toLowerCase() !== requested)) {
      return { error: 'Choose an available destination for the verified recipient and sender.' };
    }
  }

  const draft: AgentMessageDraft = {
    id: randomUUID(), actor, conversationId, contactId, recipient, senderId,
    groupChatId: conversation.is_group_chat ? conversation.group_chat_id : null,
    senderRoute: { provider: sender.provider, address: from }, destinationAddress,
    body: input.body, expiresAt: Date.now() + 10 * 60 * 1000,
  };
  const query = new URLSearchParams(contactId ? { contact: contactId, conversation: conversationId } : { group: conversationId });
  query.set('agentDraft', draft.id);
  return { pane: { title: 'Messages', href: '/messages?' + query.toString(), draft } };
}

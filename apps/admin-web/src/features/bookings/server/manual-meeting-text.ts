import 'server-only';
import type { Database } from '@altitutor/shared';
import type { SupabaseClient } from '@supabase/supabase-js';

type Client = SupabaseClient<Database>;

export async function queueManualMeetingText(db: Client, input: {
  invitationId: string;
  revision: string;
  recipientId: string;
  kind: 'student' | 'parent' | 'staff';
  phone: string;
  text: string;
}) {
  const readContact = () => db.from('contacts').select('id,is_opted_out,retired_at').eq('phone_e164', input.phone).maybeSingle();
  let contact = await readContact();
  if (contact.error) throw new Error('Could not load the text contact.');
  if (!contact.data) {
    const { error } = await db.from('contacts').insert({
      contact_type: input.kind.toUpperCase(), phone_e164: input.phone,
      student_id: input.kind === 'student' ? input.recipientId : null,
      parent_id: input.kind === 'parent' ? input.recipientId : null,
      staff_id: input.kind === 'staff' ? input.recipientId : null,
    });
    if (error && error.code !== '23505') throw new Error('Could not create the text contact.');
    contact = await readContact();
    if (contact.error || !contact.data) throw new Error('Could not read the new text contact.');
  }
  if (contact.data.is_opted_out || contact.data.retired_at) return 'missing_contact';
  const contactId = contact.data.id;

  const { data: sender, error: senderError } = await db.from('owned_numbers').select('id')
    .eq('provider', 'TWILIO').order('is_default', { ascending: false }).order('id').limit(1).maybeSingle();
  if (senderError || !sender) throw new Error('No text sender is available.');
  const readConversation = () => db.from('conversations').select('id').eq('contact_id', contactId).eq('owned_number_id', sender.id)
    .eq('is_group_chat', false).in('status', ['OPEN', 'SNOOZED']).limit(1).maybeSingle();
  let conversation = await readConversation();
  if (conversation.error) throw new Error('Could not load the text conversation.');
  if (!conversation.data) {
    const { error } = await db.from('conversations').insert({ contact_id: contactId, owned_number_id: sender.id, status: 'OPEN' });
    if (error && error.code !== '23505') throw new Error('Could not create the text conversation.');
    conversation = await readConversation();
    if (conversation.error || !conversation.data) throw new Error('Could not read the new text conversation.');
  }

  const { data: messageId, error } = await db.rpc('queue_manual_meeting_text', {
    p_invitation_id: input.invitationId, p_revision: input.revision, p_conversation_id: conversation.data.id,
    p_phone: input.phone, p_body: input.text,
  });
  if (error) throw new Error('Could not queue the meeting text.');
  if (!messageId) return null;
  // The normal scheduled-text dispatcher owns provider retries. Immediate
  // dispatch uses the same claim, so concurrent workers cannot double-send.
  await db.functions.invoke('send-message', { body: { messageId } });
  return 'sending';
}

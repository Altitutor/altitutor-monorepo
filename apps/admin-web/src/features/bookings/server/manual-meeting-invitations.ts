import 'server-only';
import { createHash } from 'node:crypto';
import { buildBookingChangedEmail, buildBookingConfirmationEmail } from '@altitutor/email';
import { bookingNotificationDateTime, type Database, type Tables } from '@altitutor/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendOperationalEmail } from '@/features/email/server/operational';
import { getBookingConfirmationUrl } from '@/shared/utils/invites';
import { queueManualMeetingText } from './manual-meeting-text';

type Client = SupabaseClient<Database>;
type Invitation = Tables<'manual_meeting_invitations'>;
const peopleTables = { student: 'students', parent: 'parents', staff: 'staff' } as const;
type PersonKind = keyof typeof peopleTables;

function recipientKind(invitation: Invitation): PersonKind {
  if (invitation.recipient_kind === 'student' || invitation.recipient_kind === 'parent' || invitation.recipient_kind === 'staff') {
    return invitation.recipient_kind;
  }
  throw new Error('Invalid meeting recipient.');
}

async function loadRecipient(db: Client, invitation: Invitation) {
  const kind = recipientKind(invitation);
  const { data, error } = kind === 'staff'
    ? await db.from('staff').select('first_name,last_name,email,phone:phone_number').eq('id', invitation.recipient_id).is('deleted_at', null).maybeSingle()
    : await db.from(peopleTables[kind]).select('first_name,last_name,email,phone').eq('id', invitation.recipient_id).is('deleted_at', null).maybeSingle();
  if (error) throw new Error('Could not load meeting recipient.');
  return {
    kind,
    name: `${data?.first_name ?? ''} ${data?.last_name ?? ''}`.trim() || (kind === 'staff' ? 'Staff member' : kind === 'student' ? 'Student' : 'Parent'),
    email: data?.email?.trim(),
    phone: data?.phone?.trim(),
  };
}

export async function manualMeetingInvitations(db: Client, sessionId: string) {
  const { data, error } = await db.from('manual_meeting_invitations').select('*').eq('session_id', sessionId).is('revoked_at', null).order('recipient_kind');
  if (error) throw new Error('Could not read meeting invitations.');
  const messages = data.flatMap(({ sms_message_id }) => sms_message_id ? [sms_message_id] : []);
  const sms = messages.length ? await db.from('messages').select('id,status,message_sid').in('id', messages) : null;
  if (sms?.error) throw new Error('Could not read meeting text delivery.');
  const textById = new Map(sms?.data?.map((message) => [message.id, message]) ?? []);
  return Promise.all(data.map(async (invitation) => ({
    id: invitation.id,
    recipientId: invitation.recipient_id,
    recipientKind: recipientKind(invitation),
    name: (await loadRecipient(db, invitation)).name,
    selected: invitation.selected,
    status: invitationDeliveryStatus(invitation, invitation.sms_message_id ? textById.get(invitation.sms_message_id) : undefined),
    url: getBookingConfirmationUrl(invitation.token),
  })));
}

function invitationDeliveryStatus(invitation: Invitation, message?: { status: string; message_sid: string | null }) {
  if (invitation.delivery_status === 'sent') return 'sent';
  if (message) {
    if (message.status === 'AMBIGUOUS') return 'unconfirmed';
    if (['FAILED', 'UNDELIVERED', 'CANCELED'].includes(message.status)) return 'failed';
    if (message.message_sid || ['SENT', 'DELIVERED', 'READ'].includes(message.status)) return 'sent';
    return 'sending';
  }
  return invitation.delivery_status === 'sending' && invitation.delivery_lease_until && Date.parse(invitation.delivery_lease_until) < Date.now()
    ? 'pending' : invitation.delivery_status;
}

export async function deliverManualMeetingInvitations(db: Client, sessionId: string, staffId: string, retryId?: string, channel?: 'text') {
  const { data: venue, error: venueError } = await db.from('vscheduling_venue_timezone').select('venue_timezone').single();
  if (venueError || !venue.venue_timezone) throw new Error('Could not load venue timezone for delivery.');

  let count: number;
  do {
    const { data, error } = await db.rpc('claim_manual_meeting_invitations', { p_session_id: sessionId, p_retry_id: retryId });
    if (error) throw new Error('Could not claim meeting invitations for delivery.');
    count = data.length;
    if (!count) return;
    const meeting = await db.from('manual_meetings').select('format,cancelled_at,completed_at,sessions!inner(start_at,end_at,status,deleted_at)')
      .eq('session_id', sessionId).maybeSingle();
    if (meeting.error) throw new Error('Could not load meeting for delivery.');
    if (!meeting.data || meeting.data.cancelled_at || meeting.data.completed_at || meeting.data.sessions.deleted_at || meeting.data.sessions.status !== 'ACTIVE') return;
    const { start_at, end_at } = meeting.data.sessions;
    if (!start_at) throw new Error('Could not load meeting time for delivery.');
    const { sessionDate, sessionTime } = bookingNotificationDateTime(start_at, end_at, venue.venue_timezone);
    const format = meeting.data.format === 'online' ? 'online' : 'in person';
    await Promise.all(data.map(async (invitation) => {
      let status = 'failed';
      try {
        const recipient = await loadRecipient(db, invitation);
        const bookingUrl = getBookingConfirmationUrl(invitation.token);
        if (channel !== 'text' && recipient.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.email)) {
          const { data: active, error: activeError } = await db.from('manual_meeting_invitations').select('id')
            .eq('id', invitation.id).eq('delivery_revision', invitation.delivery_revision).is('revoked_at', null).maybeSingle();
          if (activeError) throw new Error('Could not verify the current invitation.');
          if (!active) return;
          const template = { recipientName: recipient.name, sessionDate, sessionTime: `${sessionTime} (${format})`, bookingUrl };
          const email = invitation.update_notice
            ? buildBookingChangedEmail(template)
            : buildBookingConfirmationEmail({ ...template, studentName: recipient.name });
          const payloadHash = createHash('sha256').update(JSON.stringify([recipient.email, email])).digest('hex');
          await sendOperationalEmail({
            email, to: recipient.email, actorStaffId: staffId,
            idempotencyKey: `manual-meeting/${invitation.delivery_revision}/${payloadHash}`,
            links: [{ type: 'session', id: sessionId }, { type: recipient.kind, id: invitation.recipient_id }],
          });
          status = 'sent';
        } else if (recipient.phone && /^\+[1-9][0-9]{7,14}$/.test(recipient.phone)) {
          const action = invitation.update_notice ? 'has been updated' : 'is booked';
          const queued = await queueManualMeetingText(db, {
            invitationId: invitation.id, revision: invitation.delivery_revision, recipientId: invitation.recipient_id,
            kind: recipient.kind, phone: recipient.phone,
            text: `Your Altitutor meeting ${action} for ${sessionDate}, ${sessionTime} (${format}). View your booking: ${bookingUrl}`,
          });
          if (!queued) return;
          status = queued;
        } else {
          status = 'missing_contact';
        }
      } catch {
        // Report delivery problems per recipient. Keep contact details and
        // invitation capabilities out of console logs and API errors.
      }
      const { error: updateError } = await db.from('manual_meeting_invitations')
        .update({ delivery_status: status, delivery_lease_until: null })
        .eq('id', invitation.id).eq('delivery_revision', invitation.delivery_revision)
        .eq('delivery_lease_until', invitation.delivery_lease_until ?? '').is('revoked_at', null);
      if (updateError) throw new Error('Could not update invitation delivery status.');
    }));
  } while (!retryId && count === 12);
}

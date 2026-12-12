import 'server-only';
import { createManualMeetingProvider, retireManualMeetingRooms } from '@altitutor/shared/manual-meetings/server';
import type { manualMeetingAdminAccess } from './manual-meeting-access';
import { deliverManualMeetingInvitations } from './manual-meeting-invitations';

type AdminAccess = Extract<Awaited<ReturnType<typeof manualMeetingAdminAccess>>, { status: 200 }>;

// Run after a roster write commits. Acquiring the Session lock inside child
// row triggers would reverse the lock order used by rescheduling.
export async function reconcileManualMeetingRoster(access: AdminAccess, sessionId: string) {
  const { data: existing, error: readError } = await access.db.from('manual_meeting_invitations')
    .select('id').eq('session_id', sessionId).is('revoked_at', null);
  if (readError) throw readError;
  const { data: status, error } = await access.client.rpc('change_manual_meeting', { p_session_id: sessionId, p_action: 'sync' });
  if (error) throw error;
  if (status !== 'booked' && status !== 'confirmed') return;
  const [pending, recipients] = await Promise.all([
    access.db.from('manual_meeting_invitations').select('id,recipient_id,recipient_kind')
      .eq('session_id', sessionId).is('revoked_at', null).eq('delivery_status', 'pending'),
    access.db.rpc('manual_meeting_recipients', { p_session_id: sessionId }),
  ]);
  if (pending.error) throw pending.error;
  if (recipients.error) throw recipients.error;
  const existingIds = new Set(existing.map(({ id }) => id));
  const automatic = new Set(recipients.data.filter((person) => person.automatic).map(({ kind, id }) => `${kind}:${id}`));
  const added = pending.data.filter((invitation) => !existingIds.has(invitation.id) && automatic.has(`${invitation.recipient_kind}:${invitation.recipient_id}`));
  const key = process.env.DAILY_API_KEY;
  const results = await Promise.allSettled([
    ...added.map(({ id }) => deliverManualMeetingInvitations(access.db, sessionId, access.staffId, id)),
    key ? retireManualMeetingRooms(access.db, createManualMeetingProvider(key), sessionId) : undefined,
  ]);
  if (results.some((result) => result.status === 'rejected')) throw new Error('Some manual meeting roster effects failed.');
}

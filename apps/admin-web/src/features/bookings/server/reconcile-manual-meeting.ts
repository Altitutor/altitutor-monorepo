import 'server-only';
import { createManualMeetingProvider, retireManualMeetingRooms } from '@altitutor/shared/manual-meetings/server';
import type { manualMeetingAdminAccess } from './manual-meeting-access';
import { deliverManualMeetingInvitations } from './manual-meeting-invitations';

type AdminAccess = Extract<Awaited<ReturnType<typeof manualMeetingAdminAccess>>, { status: 200 }>;

// Run after a roster write commits. Acquiring the Session lock inside child
// row triggers would reverse the lock order used by rescheduling.
export async function reconcileManualMeetingRoster(access: AdminAccess, sessionId: string) {
  const { data: existing, error: readError } = await access.db.from('manual_meeting_invitations')
    .select('id').eq('session_id', sessionId).is('revoked_at', null).eq('selected', true);
  if (readError) throw readError;
  const { data: status, error } = await access.client.rpc('change_manual_meeting', { p_session_id: sessionId, p_action: 'sync' });
  if (error) throw error;
  if (status !== 'booked' && status !== 'confirmed') return;
  const { data: pending, error: pendingError } = await access.db.from('manual_meeting_invitations').select('id')
    .eq('session_id', sessionId).is('revoked_at', null).eq('selected', true).eq('delivery_status', 'pending');
  if (pendingError) throw pendingError;
  const existingIds = new Set(existing.map(({ id }) => id));
  const added = pending.filter(({ id }) => !existingIds.has(id));
  const key = process.env.DAILY_API_KEY;
  const results = await Promise.allSettled([
    ...added.map(({ id }) => deliverManualMeetingInvitations(access.db, sessionId, access.staffId, id)),
    key ? retireManualMeetingRooms(access.db, createManualMeetingProvider(key), sessionId) : undefined,
  ]);
  if (results.some((result) => result.status === 'rejected')) throw new Error('Some manual meeting roster effects failed.');
}

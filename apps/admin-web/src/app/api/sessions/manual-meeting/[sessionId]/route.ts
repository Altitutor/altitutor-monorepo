import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { createManualMeetingProvider, retireManualMeetingRooms } from '@altitutor/shared/manual-meetings/server';
import type { ManualMeetingStatus } from '@altitutor/shared';
import { manualMeetingAdminAccess } from '@/features/bookings/server/manual-meeting-access';
import { deliverManualMeetingInvitations, manualMeetingInvitations } from '@/features/bookings/server/manual-meeting-invitations';
import { captureApiError } from '@/lib/sentry/capture-api-error';

type Context = { params: Promise<{ sessionId: string }> };
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['confirm', 'cancel', 'restore', 'sync']) }),
  z.object({ action: z.literal('send'), invitationId: z.uuid() }),
]);

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(_request: Request, { params }: Context) {
  const { sessionId } = await params;
  if (!z.guid().safeParse(sessionId).success) return json({ error: 'Invalid meeting.' }, 400);
  try {
    const access = await manualMeetingAdminAccess();
    if (access.status !== 200) return json({ error: 'Admin access required.' }, access.status);
    const { data, error } = await access.client.from('manual_meetings')
      .select('format,confirmation,confirmed_at,cancelled_at,completed_at,sessions!inner(status,calendar_tombstone_until)')
      .eq('session_id', sessionId).maybeSingle();
    if (error) throw error;
    if (!data) return json(null);
    const status: ManualMeetingStatus = data.completed_at ? 'complete'
      : data.sessions.status !== 'ACTIVE' || data.sessions.calendar_tombstone_until ? 'cancelled'
      : data.confirmed_at ? 'confirmed' : 'booked';
    return json({
      format: data.format, status, confirmation: data.confirmation, restorable: Boolean(data.cancelled_at),
      invitations: status === 'booked' || status === 'confirmed' ? await manualMeetingInvitations(access.db, sessionId) : [],
    });
  } catch {
    captureApiError(new Error('Could not read manual meeting'), '/api/sessions/manual-meeting/[sessionId]');
    return json({ error: 'Could not load the meeting.' }, 503);
  }
}

export async function POST(request: Request, { params }: Context) {
  const { sessionId } = await params;
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!z.guid().safeParse(sessionId).success || !parsed.success) return json({ error: 'Invalid meeting request.' }, 400);
  try {
    const access = await manualMeetingAdminAccess();
    if (access.status !== 200) return json({ error: 'Admin access required.' }, access.status);
    const { action } = parsed.data;
    if (action === 'send') {
      await deliverManualMeetingInvitations(access.db, sessionId, access.staffId, parsed.data.invitationId);
      return json({ success: true });
    }

    if (action === 'sync') {
      after(async () => {
        const key = process.env.DAILY_API_KEY;
        const results = await Promise.allSettled([
          deliverManualMeetingInvitations(access.db, sessionId, access.staffId),
          key ? retireManualMeetingRooms(access.db, createManualMeetingProvider(key), sessionId) : undefined,
        ]);
        if (results.some((result) => result.status === 'rejected')) {
          captureApiError(new Error('Manual meeting participant effects could not be completed'), '/api/sessions/manual-meeting/[sessionId]');
        }
      });
      return json({ success: true });
    }

    const { data: status, error } = await access.client.rpc('change_manual_meeting', { p_session_id: sessionId, p_action: action });
    if (error) throw error;
    if (!status) return json({ error: 'This meeting is unavailable for that action.' }, 409);
    if (action === 'restore' || action === 'cancel') after(async () => {
      try {
        if (action === 'restore' && status !== 'complete') await deliverManualMeetingInvitations(access.db, sessionId, access.staffId);
        const key = process.env.DAILY_API_KEY;
        if (key) await retireManualMeetingRooms(access.db, createManualMeetingProvider(key), sessionId);
      } catch {
        captureApiError(new Error('Manual meeting effects could not be completed'), '/api/sessions/manual-meeting/[sessionId]');
      }
    });
    return json({ status });
  } catch {
    captureApiError(new Error('Could not update manual meeting'), '/api/sessions/manual-meeting/[sessionId]');
    return json({ error: 'Could not update the meeting.' }, 503);
  }
}

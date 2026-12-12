import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { createManualMeetingProvider, retireManualMeetingRooms } from '@altitutor/shared/manual-meetings/server';
import type { ManualMeetingStatus } from '@altitutor/shared';
import { manualMeetingAdminAccess } from '@/features/bookings/server/manual-meeting-access';
import { deliverManualMeetingInvitations, manualMeetingInvitations } from '@/features/bookings/server/manual-meeting-invitations';
import { reconcileManualMeetingRoster } from '@/features/bookings/server/reconcile-manual-meeting';
import { captureApiError } from '@/lib/sentry/capture-api-error';

type Context = { params: Promise<{ sessionId: string }> };
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['confirm', 'cancel', 'restore', 'sync']) }),
  z.object({ action: z.literal('select'), invitationId: z.uuid() }),
  z.object({ action: z.literal('send'), invitationId: z.uuid(), channel: z.literal('text').optional() }),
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
      .select('format,confirmation,confirmed_at,cancelled_at,completed_at,sessions!inner(status,calendar_tombstone_until,deleted_at)')
      .eq('session_id', sessionId).maybeSingle();
    if (error) throw error;
    if (!data || data.sessions.deleted_at) return json(null);
    const status: ManualMeetingStatus = data.completed_at ? 'complete'
      : data.sessions.status !== 'ACTIVE' || data.sessions.calendar_tombstone_until ? 'cancelled'
      : data.confirmed_at ? 'confirmed' : 'booked';
    const active = status === 'booked' || status === 'confirmed';
    const cleanup = active ? null : await access.db.from('manual_meeting_rooms').select('id', { head: true, count: 'exact' })
      .eq('session_id', sessionId).not('retired_at', 'is', null);
    return json({
      format: data.format, status, confirmation: data.confirmation, restorable: Boolean(data.cancelled_at),
      invitations: active ? await manualMeetingInvitations(access.db, sessionId) : [],
      roomCleanupPending: Boolean(cleanup?.count || cleanup?.error),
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
    if (action === 'send' || action === 'select') {
      const { data: selected, error } = await access.db.rpc('select_manual_meeting_invitation', {
        p_session_id: sessionId, p_invitation_id: parsed.data.invitationId,
      });
      if (error) throw error;
      if (!selected) return json({ error: 'This invitation is unavailable.' }, 409);
      if (action === 'send') await deliverManualMeetingInvitations(access.db, sessionId, access.staffId, parsed.data.invitationId, parsed.data.channel);
      return json({ success: true });
    }

    if (action === 'sync') {
      after(async () => {
        try {
          await reconcileManualMeetingRoster(access, sessionId);
        } catch {
          captureApiError(new Error('Manual meeting participant effects could not be completed'), '/api/sessions/manual-meeting/[sessionId]');
        }
      });
      return json({ success: true });
    }

    const { data: status, error } = await access.client.rpc('change_manual_meeting', { p_session_id: sessionId, p_action: action });
    if (error) throw error;
    if (!status) return json({ error: 'This meeting is unavailable for that action.' }, 409);
    if (action === 'cancel' && status === 'cancelled') {
      const key = process.env.DAILY_API_KEY;
      if (key) {
        try {
          const cleanup = await retireManualMeetingRooms(access.db, createManualMeetingProvider(key), sessionId);
          if (cleanup.failed) return json({ status, roomCleanupPending: true });
        } catch {
          return json({ status, roomCleanupPending: true });
        }
      }
    }
    if (action === 'restore' && status !== 'complete') after(async () => {
      try {
        await deliverManualMeetingInvitations(access.db, sessionId, access.staffId);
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

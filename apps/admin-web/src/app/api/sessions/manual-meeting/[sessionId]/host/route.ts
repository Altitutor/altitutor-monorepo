import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createManualMeetingProvider, manualMeetingRoomName, manualMeetingTicket, retireManualMeetingRooms, type ManualMeetingHostState } from '@altitutor/shared/manual-meetings/server';
import { manualMeetingAdminAccess } from '@/features/bookings/server/manual-meeting-access';
import { captureApiError } from '@/lib/sentry/capture-api-error';

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['view', 'start']) }),
  z.object({ action: z.enum(['heartbeat', 'leave']), roomId: z.uuid() }),
  z.object({ action: z.literal('admit'), roomId: z.uuid(), visitId: z.uuid() }),
]);

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!z.guid().safeParse(sessionId).success || !parsed.success) return json({ error: 'Invalid meeting request.' }, 400);
  try {
    const access = await manualMeetingAdminAccess();
    if (access.status !== 200) return json({ error: 'Admin access required.' }, access.status);
    const input = parsed.data;
    const command = async (action: string, roomId?: string, visitId?: string, url?: string) => {
      const { data, error } = await access.db.rpc('manual_meeting_host', {
        p_session_id: sessionId, p_staff_id: access.staffId, p_action: action,
        p_room_id: roomId, p_visit_id: visitId, p_room_url: url,
      });
      if (error) throw error;
      return data as unknown as ManualMeetingHostState | null;
    };

    if (input.action !== 'start') {
      const state = await command(input.action, 'roomId' in input ? input.roomId : undefined, 'visitId' in input ? input.visitId : undefined);
      if (!state) return json({ error: 'The meeting or guest visit is unavailable.' }, 409);
      return json({ roomId: state.room?.id, present: state.present, visits: state.visits });
    }

    const provider = createManualMeetingProvider(process.env.DAILY_API_KEY);
    await retireManualMeetingRooms(access.db, provider, sessionId);
    const started = await command('start');
    if (started?.retiring) return json({ error: 'The previous room is still closing. Please try again shortly.' }, 409);
    let room = started?.room;
    if (!room) return json({ error: 'The meeting room is unavailable. Please try again.' }, 409);
    if (room.reserved) {
      const name = manualMeetingRoomName(room.id);
      try {
        const url = await provider.createRoom(name, Math.floor(Date.parse(room.expiresAt) / 1000), 50);
        const published = await command('publish', room.id, undefined, url);
        if (!published?.room?.url) throw new Error('Meeting changed while preparing the room.');
        room = published.room;
      } catch (error) {
        await provider.closeRoom(name).catch(() => undefined);
        throw error;
      }
    }
    if (!room.url) return json({ error: 'The room is being prepared. Please try again.' }, 409);
    const ticket = await manualMeetingTicket(provider, { ...room, url: room.url }, access.staffId, 'Host');
    const current = await command('view');
    if (current?.room?.id !== room.id) return json({ error: 'The meeting room is unavailable.' }, 409);
    return json({ ticket, roomId: room.id, present: current.present, visits: current.visits });
  } catch {
    captureApiError(new Error('Manual meeting host request failed'), '/api/sessions/manual-meeting/[sessionId]/host');
    return json({ error: 'Could not open the meeting controls. Please try again.' }, 503);
  }
}

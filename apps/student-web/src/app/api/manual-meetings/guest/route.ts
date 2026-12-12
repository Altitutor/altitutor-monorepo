import { MANUAL_MEETING_TOKEN, type ManualMeetingGuestDetails } from '@altitutor/shared';
import { createManualMeetingProvider, manualMeetingTicket } from '@altitutor/shared/manual-meetings/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createServiceRoleClient, getPublicBookingVenueTimezone } from '@/features/bookings/lib/public-booking-guards';
import { captureApiError } from '@/lib/sentry/capture-api-error';

const requestSchema = z.object({
  token: z.string().regex(MANUAL_MEETING_TOKEN),
  action: z.enum(['view', 'confirm', 'wait', 'join', 'leave']),
  visitProof: z.uuid().optional(),
}).refine((value) => !['wait', 'join', 'leave'].includes(value.action) || value.visitProof);

type GuestAccess = ManualMeetingGuestDetails & {
  room?: { id: string; url: string; expiresAt: string; visitId: string };
};

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return response({ error: 'Invalid booking request.' }, 400);
  const { token, action, visitProof } = parsed.data;
  try {
    const db = createServiceRoleClient();
    const load = async () => {
      const { data, error } = await db.rpc('manual_meeting_guest', { p_token: token, p_action: action, p_visit_proof: visitProof });
      if (error) throw new Error('Meeting guest access could not be checked.');
      return data as unknown as GuestAccess | null;
    };
    const access = await load();
    if (!access) return response({ error: 'This meeting invitation is unavailable.' }, 404);
    const { room, ...details } = access;
    const timezone = await getPublicBookingVenueTimezone(db);
    if (!room || action !== 'join') return response({ ...details, timezone });

    const ticket = await manualMeetingTicket(createManualMeetingProvider(process.env.DAILY_API_KEY), room, room.visitId, 'Guest');
    // The provider call can overlap a cancellation or a new room generation.
    const current = await load();
    if (current?.room?.id !== room.id) return response({ error: 'This meeting visit is no longer available.' }, 409);
    return response({ ...details, timezone, ticket });
  } catch {
    captureApiError(new Error('Manual meeting guest request failed'), '/api/manual-meetings/guest');
    return response({ error: 'Could not check the meeting. Please try again.' }, 503);
  }
}

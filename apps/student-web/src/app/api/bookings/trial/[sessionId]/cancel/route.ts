import { captureApiError } from '@/lib/sentry/capture-api-error';
import { NextRequest, NextResponse } from 'next/server';
import {
  createServiceRoleClient,
  formatSessionDateTime,
  getMinAdvanceBookingDays,
  getPublicBookingVenueTimezone,
  isWithinMinAdvanceThreshold,
  loadPublicBookingSession,
} from '@/features/bookings/lib/public-booking-guards';
import { sendEmail } from '@/shared/lib/email';
import { buildBookingCancelledEmail } from '@altitutor/email';
import { capturePublicBookingOutcome } from '@/features/bookings/lib/capture-public-booking-outcome';
import { IN_PERSON_BOOKING_EVENTS } from '@/shared/lib/analytics/in-person-booking-event';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, props: { params: Promise<{ sessionId: string }> }) {
  const params = await props.params;
  try {
    const sessionId = params.sessionId;
    if (!sessionId) {
      return NextResponse.json({ error: 'Booking link is required' }, { status: 400 });
    }

    const supabase = createServiceRoleClient();
    const session = await loadPublicBookingSession(supabase, sessionId);
    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    if (session.status !== 'ACTIVE') {
      return NextResponse.json(
        { error: 'This booking is already cancelled' },
        { status: 409 }
      );
    }

    const [minAdvanceDays, venueTimezone] = await Promise.all([
      getMinAdvanceBookingDays(supabase),
      getPublicBookingVenueTimezone(supabase),
    ]);
    if (isWithinMinAdvanceThreshold(session.start_at, minAdvanceDays, undefined, venueTimezone)) {
      return NextResponse.json(
        {
          error: `Sessions cannot be cancelled within ${minAdvanceDays} day${minAdvanceDays === 1 ? '' : 's'} of the booking.`,
        },
        { status: 403 }
      );
    }

    const { error: updateError } = await supabase
      .from('sessions')
      .update({ status: 'INACTIVE' })
      .eq('id', session.id)
      .eq('status', 'ACTIVE');

    if (updateError) {
      console.error('Failed to soft-cancel public booking:', updateError);
      captureApiError(updateError, "/api/bookings/trial/[sessionId]/cancel");
      return NextResponse.json(
        { error: 'Failed to cancel booking' },
        { status: 500 }
      );
    }

    capturePublicBookingOutcome(request, {
      event: IN_PERSON_BOOKING_EVENTS.cancelled,
      sessionId: session.id,
      sessionType: session.type,
      studentId: session.student_id,
    });

    const { sessionDate, sessionTime } = formatSessionDateTime(
      session.start_at,
      session.end_at,
      venueTimezone
    );

    if (session.student_email) {
      try {
        await sendEmail({
          to: session.student_email,
          email: buildBookingCancelledEmail({
            recipientName: [session.student_first_name, session.student_last_name]
              .filter(Boolean)
              .join(' '),
            sessionDate,
            sessionTime,
          }),
        });
      } catch (emailError) {
        console.error('Failed to send booking cancellation email:', emailError);
      }
    }

    return NextResponse.json({
      session_id: session.id,
      status: 'INACTIVE',
      cancelled: true,
    });
  } catch (error) {
    captureApiError(error, "/api/bookings/trial/[sessionId]/cancel");
    console.error('Public booking cancel error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}

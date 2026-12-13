import { NextRequest, NextResponse } from 'next/server';
import type { Database } from '@altitutor/shared';
import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';
import { captureApiError } from '@/lib/sentry/capture-api-error';
import { isValidAvailabilityDateRange } from '@/features/bookings/lib/availability-range';
import { createClient as createUserClient } from '@/shared/lib/supabase/server-ssr';
import { loadPublicBookingSession } from '@/features/bookings/lib/public-booking-guards';

const SESSION_TYPES = new Set<Database['public']['Enums']['session_type']>([
  'DRAFTING',
  'TRIAL_SESSION',
  'SUBSIDY_INTERVIEW',
]);

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const startDate = params.get('start_date');
    const endDate = params.get('end_date');
    const sessionType = params.get('session_type') as Database['public']['Enums']['session_type'] | null;
    const subjectId = params.get('subject_id');
    const duration = Number(params.get('duration_minutes') ?? '60');
    const bookingIdentifier = params.get('booking_identifier');
    let originalSessionId = params.get('original_session_id');
    const reservationId = params.get('reservation_id');

    if (!startDate || !endDate || !sessionType || !SESSION_TYPES.has(sessionType)) {
      return NextResponse.json({ error: 'Invalid availability request' }, { status: 400 });
    }

    if (!isValidAvailabilityDateRange(startDate, endDate)) {
      return NextResponse.json({ error: 'Date range must be between 0 and 31 days' }, { status: 400 });
    }
    if (!Number.isInteger(duration) || duration < 15 || duration > 240) {
      return NextResponse.json({ error: 'Invalid session duration' }, { status: 400 });
    }

    const admin = getServerSupabaseAdmin();
    if (bookingIdentifier) {
      if (originalSessionId) return NextResponse.json({ error: 'Choose one booking context' }, { status: 400 });
      const booking = await loadPublicBookingSession(admin, bookingIdentifier);
      if (!booking || booking.status !== 'ACTIVE' || booking.type !== sessionType) {
        return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
      }
      originalSessionId = booking.id;
    }
    if ((!bookingIdentifier && originalSessionId) || reservationId) {
      const client = await createUserClient();
      const { data: { user } } = await client.auth.getUser();
      if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      if (!bookingIdentifier && originalSessionId) {
        const { data: studentId } = await client.rpc('current_student_id');
        const { data: attendance } = await admin.from('sessions_students').select('session_id')
          .eq('student_id', studentId ?? '').eq('session_id', originalSessionId).eq('planned_absence', false).maybeSingle();
        if (!attendance) return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
      }
      if (reservationId) {
        const { data: reservation } = await admin.from('slot_reservations').select('id')
          .eq('id', reservationId).eq('reserved_by', user.id).maybeSingle();
        if (!reservation) return NextResponse.json({ error: 'Reservation not found' }, { status: 404 });
      }
    }
    const { data, error } = await admin.rpc('get_booking_available_slots', {
      p_start_date: startDate,
      p_end_date: endDate,
      p_session_type: sessionType,
      p_subject_id: subjectId || undefined,
      p_duration_minutes: duration,
      p_bypass_date_restrictions: false,
      p_original_session_id: originalSessionId ?? undefined,
      p_reservation_id: reservationId ?? undefined,
    });

    if (error) throw error;
    return NextResponse.json(data ?? []);
  } catch (error) {
    captureApiError(error, '/api/bookings/availability');
    return NextResponse.json({ error: 'Failed to fetch availability' }, { status: 500 });
  }
}

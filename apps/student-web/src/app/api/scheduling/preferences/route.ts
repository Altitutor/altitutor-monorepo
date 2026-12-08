import { NextResponse } from 'next/server';
import { createStudentRequestClient, getStudentRequestToken } from '@/shared/lib/supabase/request-client';
import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';
import { parseCalendarTimezonePreference } from '@altitutor/shared';

const appKey = 'student-web';

async function authorize(request: Request) {
  const token = getStudentRequestToken(request);
  if (request.headers.has('authorization') && !token) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  const client = await createStudentRequestClient(request);
  const { data: { user } } = await client.auth.getUser(token);
  if (!user || user.is_anonymous) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };

  const { data: allowed, error } = await client.rpc('is_student');
  if (error) {
    return { error: NextResponse.json({ error: 'Calendar settings are unavailable.' }, { status: 500 }) };
  }
  if (!allowed) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };

  return { client, userId: user.id };
}

export async function GET(request: Request) {
  const access = await authorize(request);
  if (access.error) return access.error;

  const { data, error } = await access.client.from('vstudent_scheduling_timezone_preferences')
    .select('scheduling_timezone')
    .eq('app_key', appKey)
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'Unable to load the calendar timezone.' }, { status: 500 });
  const { data: venue, error: venueError } = await access.client
    .from('vscheduling_venue_timezone').select('venue_timezone').single();
  if (venueError || !venue?.venue_timezone) {
    return NextResponse.json({ error: 'Unable to load the venue timezone.' }, { status: 500 });
  }
  return NextResponse.json({ calendarTimezone: data?.scheduling_timezone ?? null, venueTimezone: venue.venue_timezone });
}

export async function PUT(request: Request) {
  const access = await authorize(request);
  if (access.error) return access.error;

  const value = parseCalendarTimezonePreference(await request.json().catch(() => undefined));
  if (value === undefined) {
    return NextResponse.json({ error: 'Choose a named timezone, or use the venue timezone.' }, { status: 400 });
  }

  const { error } = await getServerSupabaseAdmin().from('user_interface_preferences').upsert({
    auth_user_id: access.userId,
    app_key: appKey,
    scheduling_timezone: value,
  }, { onConflict: 'auth_user_id,app_key', defaultToNull: false });

  if (error?.code === '23514') {
    return NextResponse.json({ error: 'This timezone is unavailable. Choose a different timezone.' }, { status: 400 });
  }
  if (error) return NextResponse.json({ error: 'Unable to save the calendar timezone.' }, { status: 500 });

  return NextResponse.json({ calendarTimezone: value });
}

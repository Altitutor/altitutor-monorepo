import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role';
import { parseCalendarTimezonePreference } from '@altitutor/shared';

const appKey = 'tutor-web';

async function authorize(request: NextRequest) {
  const client = await createClient(request);
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const { data: { user } } = await client.auth.getUser(token);
  if (!user || user.is_anonymous || (request.headers.has('authorization') && !token)) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };

  const { data: allowed, error } = await client.rpc('is_tutor');
  if (error) {
    return { error: NextResponse.json({ error: 'Calendar settings are unavailable.' }, { status: 500 }) };
  }
  if (!allowed) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };

  return { client, userId: user.id };
}

export async function GET(request: NextRequest) {
  const access = await authorize(request);
  if (access.error) return access.error;

  const { data, error } = await access.client.from('vtutor_scheduling_timezone_preferences')
    .select('scheduling_timezone')
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'Unable to load the calendar timezone.' }, { status: 500 });
  const { data: venue, error: venueError } = await access.client
    .from('vscheduling_venue_timezone').select('venue_timezone').single();
  if (venueError || !venue?.venue_timezone) {
    return NextResponse.json({ error: 'Unable to load the venue timezone.' }, { status: 500 });
  }
  return NextResponse.json({ calendarTimezone: data?.scheduling_timezone ?? null, venueTimezone: venue.venue_timezone });
}

export async function PUT(request: NextRequest) {
  const access = await authorize(request);
  if (access.error) return access.error;

  const value = parseCalendarTimezonePreference(await request.json().catch(() => undefined));
  if (value === undefined) {
    return NextResponse.json({ error: 'Choose a named timezone, or use the venue timezone.' }, { status: 400 });
  }

  const { error } = await getServiceRoleClient().from('user_interface_preferences').upsert({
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

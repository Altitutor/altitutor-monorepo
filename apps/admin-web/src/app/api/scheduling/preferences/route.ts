import { NextResponse } from 'next/server';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { supabaseAdmin } from '@/shared/lib/supabase/server/admin';
import { parseCalendarTimezonePreference } from '@altitutor/shared';

const appKey = 'admin-web';

async function authorize() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };

  const { data: allowed, error } = await client.rpc('is_adminstaff_active');
  if (error || !supabaseAdmin) {
    return { error: NextResponse.json({ error: 'Calendar settings are unavailable.' }, { status: 500 }) };
  }
  if (!allowed) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };

  return { db: supabaseAdmin, userId: user.id };
}

export async function GET() {
  const access = await authorize();
  if (access.error) return access.error;

  const { data, error } = await access.db.from('user_interface_preferences')
    .select('scheduling_timezone')
    .eq('auth_user_id', access.userId)
    .eq('app_key', appKey)
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'Unable to load the calendar timezone.' }, { status: 500 });
  const { data: venue, error: venueError } = await access.db
    .from('vscheduling_venue_timezone').select('venue_timezone').single();
  if (venueError || !venue?.venue_timezone) {
    return NextResponse.json({ error: 'Unable to load the venue timezone.' }, { status: 500 });
  }
  return NextResponse.json({ calendarTimezone: data?.scheduling_timezone ?? null, venueTimezone: venue.venue_timezone });
}

export async function PUT(request: Request) {
  const access = await authorize();
  if (access.error) return access.error;

  const value = parseCalendarTimezonePreference(await request.json().catch(() => undefined));
  if (value === undefined) {
    return NextResponse.json({ error: 'Choose a named timezone, or use the venue timezone.' }, { status: 400 });
  }

  const { error } = await access.db.from('user_interface_preferences').upsert({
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

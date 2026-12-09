import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';

export type RoutingDecision = {
  dial?: string; // Phone number to dial (E164 format)
  say?: string; // Text-to-speech message
  play?: string; // Audio file URL
  callerId?: string; // Optional: Caller ID to use when dialing. If omitted, Twilio preserves original caller's number
};

const closedMessage = 'Thank you for calling. Our office is currently closed. Please call back during business hours.';

export async function hasStaffedAdminShift(supabase: SupabaseClient, at: Date): Promise<boolean | null> {
  const instant = at.toISOString();
  const { data, error } = await supabase.from('sessions')
    .select('id, sessions_staff!inner(member:staff!sessions_staff_staff_id_fkey!inner(id))')
    .eq('type', 'ADMIN_SHIFT')
    .eq('status', 'ACTIVE')
    .is('calendar_tombstone_until', null)
    .lte('start_at', instant)
    .gt('end_at', instant)
    .eq('sessions_staff.planned_absence', false)
    .eq('sessions_staff.member.status', 'ACTIVE')
    .limit(1);

  if (error) {
    console.error('[twilio-voice-inbound] Staffed shift lookup failed', { code: error.code });
    return null;
  }
  return Boolean(data?.length);
}

async function getOnCallStaff(supabase: SupabaseClient, at: Date): Promise<string | null> {
  const { data: venue, error: venueError } = await supabase.from('vscheduling_venue_timezone')
    .select('venue_timezone')
    .maybeSingle();
  // The voice handler deploys before migrations when the old schema is still
  // in use. Until it has a venue setting, its established clock is Adelaide.
  const beforeVenueMigration = venueError?.code === 'PGRST205' || venueError?.code === '42P01';
  const timezone = beforeVenueMigration ? 'Australia/Adelaide' : venue?.venue_timezone;
  if (typeof timezone !== 'string') {
    console.error('[twilio-voice-inbound] Venue timezone lookup failed', { code: venueError?.code });
    return null;
  }

  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(at);
  const weekday = new Intl.DateTimeFormat('en-AU', { timeZone: timezone, weekday: 'short' }).format(at);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday);

  const { data: schedule } = await supabase.from('on_call_schedules')
    .select('staff_id')
    .eq('day_of_week', day)
    .eq('is_active', true)
    .lte('start_time', time)
    .gte('end_time', time)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!schedule) return null;
  const { data: staff } = await supabase.from('staff')
    .select('phone_number')
    .eq('id', schedule.staff_id)
    .not('phone_number', 'is', null)
    .maybeSingle();

  return staff?.phone_number ?? null;
}

export async function determineCallRouting(
  supabase: SupabaseClient,
  toNumber: string,
  at = new Date(),
): Promise<RoutingDecision> {
  const { data: ownedNumber } = await supabase.from('owned_numbers')
    .select('id')
    .eq('phone_e164', toNumber)
    .maybeSingle();

  if (!ownedNumber) return { say: 'Sorry, this number is not configured. Please contact support.' };

  const { data: rules } = await supabase.from('call_routing_rules')
    .select('rule_type, forward_to_phone, message_type, message_text, audio_url')
    .eq('owned_number_id', ownedNumber.id)
    .eq('is_active', true)
    .order('priority', { ascending: true });

  let isStaffed: boolean | null | undefined;
  for (const rule of rules ?? []) {
    if (rule.rule_type === 'DEFAULT') {
      if (rule.message_type === 'AUDIO' && rule.audio_url) return { play: rule.audio_url };
      if (rule.message_text) return { say: rule.message_text };
      continue;
    }

    if (isStaffed === undefined) isStaffed = await hasStaffedAdminShift(supabase, at);
    if (rule.rule_type === 'BUSINESS_HOURS' && isStaffed && rule.forward_to_phone) {
      return { dial: rule.forward_to_phone };
    }
    if (rule.rule_type === 'ON_CALL' && isStaffed === false) {
      const onCallPhone = await getOnCallStaff(supabase, at);
      if (onCallPhone) return { dial: onCallPhone };
    }
  }
  return { say: closedMessage };
}

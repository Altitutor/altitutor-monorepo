import { assertEquals } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { determineCallRouting } from './routing.ts';

const at = new Date('2026-12-07T14:00:00Z');

function fixture(staffed: boolean | null) {
  const calls: string[] = [];
  const scheduleFilters: Record<string, unknown> = {};
  const results: Record<string, { data: unknown; error: { code: string } | null }> = {
    owned_numbers: { data: { id: 'line' }, error: null },
    call_routing_rules: {
      data: [
        { rule_type: 'BUSINESS_HOURS', forward_to_phone: 'shift-phone' },
        { rule_type: 'ON_CALL' },
        { rule_type: 'DEFAULT', message_type: 'TTS', message_text: 'Closed for today' },
      ], error: null,
    },
    sessions: staffed === null
      ? { data: null, error: { code: 'PGRST000' } }
      : { data: staffed ? [{ id: 'admin-shift' }] : [], error: null },
    vscheduling_venue_timezone: { data: { venue_timezone: 'Australia/Adelaide' }, error: null },
    on_call_schedules: { data: { staff_id: 'on-call-member' }, error: null },
    staff: { data: { phone_number: 'on-call-phone' }, error: null },
  };
  const client = {
    from(table: string) {
      calls.push(table);
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          if (table === 'on_call_schedules') scheduleFilters[column] = value;
          return query;
        },
        is: () => query,
        lte: (column: string, value: unknown) => {
          if (table === 'on_call_schedules') scheduleFilters[column] = value;
          return query;
        },
        gt: () => query,
        gte: () => query,
        order: () => query,
        limit: () => query,
        not: () => query,
        maybeSingle: () => Promise.resolve(results[table]),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(results[table]).then(resolve),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, calls, scheduleFilters, results };
}

Deno.test('Business Hours forwards to the configured line during a staffed Admin Shift', async () => {
  const { client, calls } = fixture(true);
  assertEquals(await determineCallRouting(client, 'line', at), { dial: 'shift-phone' });
  assertEquals(calls, ['owned_numbers', 'call_routing_rules', 'sessions']);
});

Deno.test('outside staffed shifts On Call uses the venue weekday and clock', async () => {
  const { client, calls, scheduleFilters } = fixture(false);
  assertEquals(await determineCallRouting(client, 'line', at), { dial: 'on-call-phone' });
  assertEquals(scheduleFilters.day_of_week, 2); // Tuesday in Adelaide, Monday in UTC.
  assertEquals(scheduleFilters.start_time, '00:30');
  assertEquals(calls.filter((name) => name === 'sessions').length, 1);
});

Deno.test('the existing fallback plays when no shift or On Call schedule covers the call', async () => {
  const { client, results } = fixture(false);
  results.on_call_schedules = { data: null, error: null };
  assertEquals(await determineCallRouting(client, 'line', at), { say: 'Closed for today' });
});

Deno.test('a coverage lookup error uses the fallback without assuming after-hours coverage', async () => {
  const { client, calls } = fixture(null);
  assertEquals(await determineCallRouting(client, 'line', at), { say: 'Closed for today' });
  assertEquals(calls.includes('on_call_schedules'), false);
});

Deno.test('On Call can still resolve hours when the venue setting has not migrated', async () => {
  const { client, results, scheduleFilters } = fixture(false);
  results.vscheduling_venue_timezone = { data: null, error: { code: 'PGRST205' } };
  assertEquals(await determineCallRouting(client, 'line', at), { dial: 'on-call-phone' });
  assertEquals(scheduleFilters.day_of_week, 2);
});

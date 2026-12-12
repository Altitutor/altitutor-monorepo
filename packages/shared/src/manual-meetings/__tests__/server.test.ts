import { createClient } from '@supabase/supabase-js';
import type { Database } from '../../supabase/generated';
import { manualMeetingTicket, retireManualMeetingRooms } from '../server';

it('issues a short entry ticket without ejecting a guest already in the call', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2030-01-01T09:00:00Z'));
  try {
    const token = jest.fn().mockResolvedValue('fixture-token');
    const ticket = await manualMeetingTicket({ token }, {
      id: 'fixture-room', url: 'https://fixture.daily.co/meeting-fixture-room', expiresAt: '2030-01-01T10:00:00Z',
    }, 'fixture-visit', 'Guest');
    expect(ticket.token).toBe('fixture-token');
    expect(token).toHaveBeenCalledWith('meeting-fixture-room', 'fixture-visit', 'Guest', Date.parse('2030-01-01T09:02:00Z') / 1000, {
      canSend: true, canReceive: true, ejectAtExpiration: false,
    });
  } finally {
    now.mockRestore();
  }
});

it('reschedules a failed room retirement while processing other retired rooms', async () => {
  const operations: Array<{ url: URL; method: string; body: unknown }> = [];
  const client = createClient<Database>('https://fixture.invalid', 'fictional-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      operations.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      return method === 'GET' ? Response.json([{ id: 'broken' }, { id: 'healthy' }]) : new Response(null, { status: 204 });
    } },
  });
  const closeRoom = jest.fn(async (name: string) => {
    if (name === 'meeting-broken') throw new Error('Fictional temporary provider failure');
  });

  expect(await retireManualMeetingRooms(client, { closeRoom })).toEqual({ failed: 1, retired: 1 });
  expect(operations[0]?.url.pathname).toBe('/rest/v1/rpc/reconcile_manual_meeting_rooms');
  expect(operations[1]?.url.searchParams.get('order')).toBe('retry_retirement_at.asc,retired_at.asc');
  expect(operations.find(({ method }) => method === 'PATCH')).toEqual(expect.objectContaining({
    url: expect.objectContaining({ search: expect.stringContaining('id=eq.broken') }),
    body: { retry_retirement_at: expect.any(String) },
  }));
  expect(operations.find(({ method }) => method === 'DELETE')?.url.searchParams.get('id')).toBe('eq.healthy');
});

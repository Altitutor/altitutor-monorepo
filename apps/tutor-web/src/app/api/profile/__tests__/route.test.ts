/** @jest-environment node */

import * as Sentry from '@sentry/nextjs';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { instrumentSupabaseClient } from '@/lib/sentry/instrument-supabase-client';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role';
import type { Database } from '@altitutor/shared';
import { PATCH } from '../route';

jest.mock('@/shared/lib/supabase/server-ssr');
jest.mock('@/shared/lib/supabase/service-role');

const events: Sentry.ErrorEvent[] = [];
const dsn = 'https://public@sentry.example/1';
const previousDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const submittedPhone = '+4920000000000000';
const submittedBirthday = '1999-01-02';
const privateDetail = `Synthetic row: ${submittedPhone}, ${submittedBirthday}`;
const fetchDatabase = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const rpc = jest.fn();

beforeAll(() => {
  process.env.NEXT_PUBLIC_SENTRY_DSN = dsn;
  Sentry.init({
    dsn,
    defaultIntegrations: false,
    tracesSampleRate: 0,
    sendClientReports: false,
    transport: () => ({
      send: async () => { throw new Error('Offline test transport must not send'); },
      flush: async () => true,
    }),
    beforeSend: (event) => { events.push(event); return null; },
  });
});

beforeEach(() => {
  events.length = 0;
  fetchDatabase.mockReset();
  rpc.mockReset().mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: 'synthetic-tutor' });
  jest.mocked(createClient).mockResolvedValue({ rpc } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(getServiceRoleClient).mockReturnValue(instrumentSupabaseClient(createSupabaseClient<Database>(
    'https://database.example', 'fixture-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchDatabase },
    },
  )));
});

afterAll(async () => {
  await Sentry.close();
  if (previousDsn === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
  else process.env.NEXT_PUBLIC_SENTRY_DSN = previousDsn;
});

function request() {
  return new NextRequest('http://localhost/api/profile', {
    method: 'PATCH',
    body: JSON.stringify({ phone_number: submittedPhone, birthday: submittedBirthday }),
  });
}

function rejectUpdate(code: string, message: string) {
  fetchDatabase.mockResolvedValueOnce(Response.json({ code, message, details: privateDetail }, { status: 400 }));
}

it.each([
  ['P0001', `Invalid phone number format. Expected E.164 format, got: ${submittedPhone}`],
  ['23514', 'new row for relation "staff" violates check constraint "staff_phone_e164_check"'],
])('does not collect handled or automatic SDK events for a %s format rejection', async (code, message) => {
  rejectUpdate(code, message);
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await PATCH(request());
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'Enter a valid phone number with a country code and no more than 15 digits.',
    });
    await Sentry.flush(1000);
    expect(events).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it.each(['22008', 'P0001'])('reports an unrelated %s rejection as a sanitized 500', async (code) => {
  rejectUpdate(code, `Unrelated database error: ${submittedBirthday}`);
  const safeMessage = `Tutor profile update failed (${code})`;
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await PATCH(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Failed to update profile' });
    await Sentry.flush(1000);
    expect(events).toHaveLength(1);
    expect(events[0].exception?.values?.[0].value).toBe(safeMessage);
    expect(JSON.stringify(events)).not.toContain(submittedPhone);
    expect(JSON.stringify(events)).not.toContain(submittedBirthday);
    expect(log.mock.calls).toEqual([[safeMessage]]);
  } finally {
    log.mockRestore();
  }
});

it('denies writes when Tutor authorization fails', async () => {
  rpc.mockReset().mockResolvedValueOnce({ data: false });
  const response = await PATCH(request());
  expect(response.status).toBe(403);
  expect(rpc).toHaveBeenCalledWith('is_tutor');
  expect(fetchDatabase).not.toHaveBeenCalled();
});

it('reports the failing operation when setting up the profile write throws', async () => {
  jest.mocked(getServiceRoleClient).mockImplementationOnce(() => { throw new Error(privateDetail); });
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await PATCH(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal server error' });
    await Sentry.flush(1000);
    const safeMessage = 'Unexpected error updating Tutor profile (prepare profile update)';
    expect(events).toHaveLength(1);
    expect(events[0].exception?.values?.[0].value).toBe(safeMessage);
    expect(JSON.stringify(events)).not.toContain(privateDetail);
    expect(log.mock.calls).toEqual([[safeMessage]]);
  } finally {
    log.mockRestore();
  }
});

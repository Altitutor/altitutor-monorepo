import { randomUUID } from 'node:crypto';
import type { Database } from '@altitutor/shared';
import { createClient } from '@supabase/supabase-js';
import { QueryClient } from '@tanstack/react-query';
import { studentSessionsApi } from '@/shared/api/sessions';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import {
  createTimetableDiagnostic,
  observeTimetableAuth,
  sendTimetableDiagnostic,
  setTimetableDiagnosticSink,
} from '../timetable-diagnostic';

jest.mock('@/shared/lib/supabase/client', () => ({ getSupabaseClient: jest.fn() }));

const queryKey = ['student', 'sessions', 'synthetic-week'];
const syntheticFailure = new Error('synthetic error excluded from evidence');
const capture = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  capture.mockReset();
  setTimetableDiagnosticSink(capture);
  observeTimetableAuth(true, 'boundary');
});

afterEach(() => {
  setTimetableDiagnosticSink(undefined);
  jest.useRealTimers();
});

it('only reports the exact terminal error when it renders and skips a successful retry', async () => {
  const client = new QueryClient();
  const diagnostic = createTimetableDiagnostic();
  const detach = diagnostic.attach();
  let first = true;
  const result = client.fetchQuery({
    queryKey,
    retry: 1,
    retryDelay: 10,
    queryFn: async () => {
      const failure = diagnostic.begin();
      if (first) {
        first = false;
        failure(502, syntheticFailure);
        throw syntheticFailure;
      }
      return [];
    },
  });
  await jest.advanceTimersByTimeAsync(20);
  await expect(result).resolves.toEqual([]);
  diagnostic.rendered(client.getQueryState(queryKey)?.error);
  expect(capture).not.toHaveBeenCalled();
  await expect(client.fetchQuery({queryKey, retry: false, queryFn: async () => {
    diagnostic.begin()(502, syntheticFailure);
    throw syntheticFailure;
  }})).rejects.toBe(syntheticFailure);
  diagnostic.rendered(new Error('other query')); // No message/code comparison.
  expect(capture).not.toHaveBeenCalled();
  diagnostic.rendered(client.getQueryState(queryKey)?.error);
  diagnostic.rendered(client.getQueryState(queryKey)?.error);
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledWith({ status: 502, browserSession: 'present', refreshOrder: 'unobserved' });
  detach();
  client.clear();
});

it.each(['account transition', 'expiry', 'unmount'] as const)('discards pending evidence after %s', async boundary => {
  const diagnostic = createTimetableDiagnostic();
  const detach = diagnostic.attach();
  const failure = diagnostic.begin();
  if (boundary === 'account transition') observeTimetableAuth(true, 'boundary');
  else if (boundary === 'expiry') await jest.advanceTimersByTimeAsync(30_001);
  else { detach(); await jest.advanceTimersByTimeAsync(1); }
  failure(502, syntheticFailure);
  diagnostic.rendered(syntheticFailure);
  expect(capture).not.toHaveBeenCalled();
  detach();
});

it('constructs the envelope from known fields only rather than enriching it from Sentry scope', () => {
  const sendEnvelope = jest.fn();
  const client = {
    sendEnvelope, getOptions: () => ({ release: 'owned-release', environment: 'local' }),
  } as unknown as Parameters<typeof sendTimetableDiagnostic>[0];
  Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true });
  sendTimetableDiagnostic(client, { status: 0, browserSession: 'unknown', refreshOrder: 'unobserved' });
  const [[header, [[item, event]]]] = sendEnvelope.mock.calls[0];
  expect(item).toEqual({ type: 'event' });
  expect(header.event_id).toBe(event.event_id);
  expect(header).not.toHaveProperty('trace');
  expect(event).not.toHaveProperty('user');
  expect(event).not.toHaveProperty('request');
  expect(event).not.toHaveProperty('breadcrumbs');
  expect(event.contexts).toEqual({ student_timetable: {
    endpoint: 'vstudent_operational_session_base', status: 0, browser_session: 'unknown',
    sdk_refresh: 'unobserved', outcome: 'error_rendered',
  } });
});

it('keeps the terminal error intact when the diagnostic sink throws', () => {
  capture.mockImplementation(() => { throw new Error('synthetic sink failure'); });
  const diagnostic = createTimetableDiagnostic();
  const detach = diagnostic.attach();
  diagnostic.begin()(502, syntheticFailure);
  expect(() => diagnostic.rendered(syntheticFailure)).not.toThrow();
  expect(capture).toHaveBeenCalledTimes(1);
  detach();
});

it('does not donate a canceled warm-cache failure to its successful replacement', async () => {
  const client = new QueryClient();
  const diagnostic = createTimetableDiagnostic();
  const detach = diagnostic.attach();
  client.setQueryData(queryKey, ['cached']);
  let first = true;
  const query = client.getQueryCache().find({ queryKey, exact: true });
  if (!query) throw new Error('fixture query missing');
  const options = { queryKey, retry: 1, retryDelay: 10_000, queryFn: async () => {
    const failure = diagnostic.begin();
    if (first) {
      first = false;
      failure(502, syntheticFailure);
      throw syntheticFailure;
    }
    return ['replacement'];
  } };
  const meta = {};
  const original = query.fetch(options, { meta }).catch(() => undefined);
  await jest.advanceTimersByTimeAsync(5);
  expect(query.state.fetchFailureCount).toBe(1);
  await expect(query.fetch(options, { cancelRefetch: true, meta })).resolves.toEqual(['replacement']);
  await original;
  diagnostic.rendered(client.getQueryState(queryKey)?.error);
  // Even the original error's reference is no longer eligible for a later render.
  diagnostic.rendered(syntheticFailure);
  expect(capture).not.toHaveBeenCalled();
  detach();
  client.clear();
});

it.each(['synthetic failure', 42, true])('preserves a scalar JSON rejection (%p) at the sessions API seam', async scalar => {
  const fetch = jest.fn().mockResolvedValue({
    ok: false, status: 400, statusText: 'Bad Request', text: async () => JSON.stringify(scalar),
  });
  jest.mocked(getSupabaseClient).mockReturnValue(createClient<Database>(
    'http://127.0.0.1:54321', 'synthetic-key', {
      auth: {
        storageKey: `timetable-scalar-${typeof scalar}`,
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: { fetch },
    },
  ));
  const diagnostic = createTimetableDiagnostic();
  const detach = diagnostic.attach();
  try {
    const request = studentSessionsApi.list('2026-12-21', '2026-12-27', undefined, diagnostic.begin());
    await expect(request).rejects.toBe(scalar);
    diagnostic.rendered(await request.catch(error => error));
    expect(capture).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    detach();
    jest.mocked(getSupabaseClient).mockReset();
  }
});

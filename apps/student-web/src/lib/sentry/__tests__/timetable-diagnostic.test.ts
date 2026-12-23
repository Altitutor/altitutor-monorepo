import { QueryClient } from '@tanstack/react-query';
import {
  createTimetableDiagnostic,
  observeTimetableAuth,
  sanitizeTimetableDiagnostic,
} from '../timetable-diagnostic';

const queryKey = ['student', 'sessions', 'synthetic-week'];
const syntheticFailure = new Error('synthetic error excluded from evidence');

beforeEach(() => {
  jest.useFakeTimers();
  observeTimetableAuth(true, 'boundary');
});

afterEach(() => jest.useRealTimers());

it('emits only after the exact retry result rendered with ordered SDK evidence', async () => {
  const client = new QueryClient();
  const capture = jest.fn();
  const diagnostic = createTimetableDiagnostic(queryKey, capture);
  let first = true;
  const result = client.fetchQuery({
    queryKey,
    retry: 1,
    retryDelay: 10,
    queryFn: async ({ client }) => {
      const status = diagnostic.begin(client);
      if (first) {
        first = false;
        await jest.advanceTimersByTimeAsync(1);
        observeTimetableAuth(true, 'same_session_refresh');
        status?.(502);
        throw syntheticFailure;
      }
      status?.(200);
      return [];
    },
  });
  await jest.advanceTimersByTimeAsync(20);
  await expect(result).resolves.toEqual([]);
  expect(capture).not.toHaveBeenCalled();
  diagnostic.rendered(client.getQueryState(['unrelated']), false);
  expect(capture).not.toHaveBeenCalled();
  const state = client.getQueryState(queryKey);
  diagnostic.rendered(state, false);
  diagnostic.rendered(state, false);
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture.mock.calls[0][0].contexts.student_timetable).toEqual({
    endpoint: 'vstudent_operational_session_base', status: 502, browser_session: 'present',
    sdk_refresh: 'during_read', outcome: 'retry_rendered',
  });
  client.clear();
});

it.each(['account transition', 'expiry'] as const)('discards pending evidence after %s', async (boundary) => {
  const client = new QueryClient();
  const capture = jest.fn();
  const diagnostic = createTimetableDiagnostic(queryKey, capture);
  let complete: (() => void) | undefined;
  const result = client.fetchQuery({
    queryKey,
    retry: false,
    queryFn: ({ client }) => new Promise((_resolve, reject) => {
      const status = diagnostic.begin(client);
      complete = () => { status?.(502); reject(syntheticFailure); };
    }),
  }).catch(() => undefined);
  if (boundary === 'account transition') observeTimetableAuth(true, 'boundary');
  else await jest.advanceTimersByTimeAsync(30_001);
  complete?.();
  await result;
  diagnostic.rendered(client.getQueryState(queryKey), true);
  expect(capture).not.toHaveBeenCalled();
  diagnostic.dispose();
  client.clear();
});

it('rebuilds the event after enrichment, excluding all other context and envelope trace data', () => {
  const event = sanitizeTimetableDiagnostic({
    type: undefined,
    user: { id: 'synthetic-account' },
    request: { url: 'https://synthetic.test/classes?student=private' },
    exception: { values: [{ value: 'private error' }] },
    breadcrumbs: [{ message: 'private breadcrumb' }],
    tags: { replayId: 'private-replay' },
    sdkProcessingMetadata: { private: true },
    contexts: {
      student_timetable: {
        endpoint: 'vstudent_operational_session_base', status: 0, browser_session: 'unknown',
        sdk_refresh: 'unobserved', outcome: 'error_rendered', other: 'private field',
      },
      another: { account: 'private context' },
    },
  });
  const payload = JSON.stringify(event);
  expect(payload).not.toMatch(/private|synthetic-account|synthetic\.test|request|breadcrumbs|exception|replayId|sdkProcessingMetadata/);
  expect(event?.contexts).toEqual({ student_timetable: {
    endpoint: 'vstudent_operational_session_base', status: 0, browser_session: 'unknown',
    sdk_refresh: 'unobserved', outcome: 'error_rendered',
  } });
});

it('keeps the terminal query error intact when the diagnostic sink throws', async () => {
  const client = new QueryClient();
  const capture = jest.fn(() => { throw new Error('synthetic sink failure'); });
  const diagnostic = createTimetableDiagnostic(queryKey, capture);
  await expect(client.fetchQuery({
    queryKey,
    retry: false,
    queryFn: async ({ client }) => {
      diagnostic.begin(client)?.(502);
      throw syntheticFailure;
    },
  })).rejects.toBe(syntheticFailure);
  expect(() => diagnostic.rendered(client.getQueryState(queryKey), true)).not.toThrow();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(queryKey)?.error).toBe(syntheticFailure);
  client.clear();
});

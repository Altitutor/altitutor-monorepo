import * as Sentry from '@sentry/nextjs';
import { createNotificationRealtimeDiagnostics } from '@altitutor/shared';

jest.mock('@sentry/nextjs', () => ({
  init: jest.fn(), replayIntegration: jest.fn(() => ({ name: 'Replay' })),
  feedbackIntegration: jest.fn(() => ({ name: 'Feedback' })), captureRouterTransitionStart: jest.fn(),
}));

// Exercise the actual init callbacks as well as the shared resolver. No transport runs.
describe('tutor browser collection', () => {
  const originalEnv = process.env;
  afterEach(() => { process.env = originalEnv; jest.clearAllMocks(); });
  function initialize(env: Record<string, string>) {
    process.env = { ...originalEnv, NODE_ENV: 'production', NEXT_PUBLIC_SENTRY_DSN: 'https://public@sentry.example/1', NEXT_PUBLIC_SENTRY_DISABLED: '', NEXT_PUBLIC_SENTRY_TEST_OPT_IN: '', ...env };
    jest.isolateModules(() => jest.requireActual('@/instrumentation-client'));
    return jest.mocked(Sentry.init).mock.calls.at(-1)?.[0] as (Parameters<typeof Sentry.init>[0] & { replaysSessionSampleRate?: number; replaysOnErrorSampleRate?: number }) | undefined;
  }
  it.each(['local', 'preview', 'development', 'production'])('does not report automatic localhost events even from a %s build', (deployment) => {
    const options = initialize({ NEXT_PUBLIC_SENTRY_DEPLOYMENT_ENVIRONMENT: deployment });
    const beforeSend = options?.beforeSend as (event: Sentry.ErrorEvent, hint: Sentry.EventHint) => unknown;
    expect(beforeSend({ type: undefined, message: 'Unexpected production error' }, {})).toBeNull();
    expect(beforeSend({ type: 'feedback' } as unknown as Sentry.ErrorEvent, {})).not.toBeNull();
    expect(options?.tracesSampleRate).toBe(0);
    expect(options?.replaysSessionSampleRate).toBe(0);
    expect(options?.replaysOnErrorSampleRate).toBe(0);
    const integrations = options?.integrations as (defaults: { name: string }[]) => { name: string }[];
    expect(integrations([{ name: 'BrowserSession' }]).map((integration) => integration.name)).toEqual(['Feedback']);
  });
  it('preserves unexpected failures under explicit telemetry test opt-in', () => {
    const options = initialize({ NEXT_PUBLIC_SENTRY_TEST_OPT_IN: 'true' });
    const beforeSend = options?.beforeSend as (event: Sentry.ErrorEvent, hint: Sentry.EventHint) => unknown;
    const failure: Sentry.ErrorEvent = { type: undefined, exception: { values: [{ value: 'permission denied for function ucat_study_plan_task_has_active_work' }] } };
    expect(beforeSend(failure, {})).toBe(failure);
    expect(options?.environment).toBe('sentry-test');
    expect(options?.replaysSessionSampleRate).toBe(0);
    expect(options?.replaysOnErrorSampleRate).toBe(0.1);
  });
  it('strips inherited private data from handled interview failure events', () => {
    const options = initialize({ NEXT_PUBLIC_SENTRY_TEST_OPT_IN: 'true' });
    const beforeSend = options?.beforeSend as (event: Sentry.ErrorEvent, hint: Sentry.EventHint) => Sentry.ErrorEvent | null;
    const sent = beforeSend({
      type: undefined, message: 'private provider message',
      tags: { 'interview.failure': 'true', app: 'tutor-web', 'interview.source': 'sdk', 'interview.category': 'connection', 'interview.phase': 'questions', 'interview.state': 'joined', privateTag: 'private room' },
      user: { id: 'private student', email: 'private email' },
      request: { url: 'https://private/round?token=private' }, breadcrumbs: [{ message: 'private device label' }],
      extra: { token: 'private token' }, exception: { values: [{ value: 'private SDK details' }] },
      contexts: { browser: { name: 'Safari', version: '18.1' }, trace: { trace_id: 'private trace', span_id: 'private span' } },
    }, {});
    expect(sent?.message).toBe('Interview call failed');
    expect(sent?.contexts).toEqual({ browser: { name: 'Safari', version: '18.1' } });
    expect(JSON.stringify(sent)).not.toContain('private');
  });
  it('reports notification subscription failures without inherited telemetry data', () => {
    const options = initialize({ NEXT_PUBLIC_SENTRY_TEST_OPT_IN: 'true' });
    const capture = jest.fn();
    const diagnostics = createNotificationRealtimeDiagnostics('tutor-web', capture);
    diagnostics('00000000-0000-0000-0000-000000000001').onSystem({
      extension: 'postgres_changes', status: 'error', message: 'private provider message',
    });
    const beforeSend = options?.beforeSend as (event: Sentry.ErrorEvent, hint: Sentry.EventHint) => unknown;
    const sent = beforeSend({
      ...capture.mock.calls[0][0], release: 'test-release',
      user: { id: 'private user' }, request: { url: 'https://private.example' },
      breadcrumbs: [{ message: 'private breadcrumb' }], extra: { data: 'private payload' },
    }, {});
    expect(sent).toMatchObject({
      release: 'test-release',
      tags: { app: 'tutor-web', 'notification.realtime.failure': 'postgres_changes_error', 'notification.realtime.staff_filter': 'uuid' },
    });
    expect(JSON.stringify(sent)).not.toMatch(/private|00000000/);
  });
  it('sends only allowlisted picker timeout evidence and respects collection policy', () => {
    const event: Sentry.ErrorEvent = {
      type: undefined, message: 'Tutor UCAT stem picker statement timeout',
      tags: { 'ucat.stem_picker.stage': 'continuation', 'ucat.stem_picker.published_only': false, private: 'private tag' },
      extra: { requested_size: 500, elapsed_ms: 8004, cursor: 'private cursor' },
      release: 'test-release', environment: 'sentry-test',
      user: { id: 'private tutor' }, request: { url: 'https://private.example' },
      breadcrumbs: [{ message: 'private request' }], exception: { values: [{ value: 'private details' }] },
      contexts: { trace: { trace_id: 'private trace', span_id: 'private span' } },
    };
    const local = initialize({});
    expect(local?.beforeSend?.(event, {})).toBeNull();

    const enabled = initialize({ NEXT_PUBLIC_SENTRY_TEST_OPT_IN: 'true' });
    const sent = enabled?.beforeSend?.(event, {});
    expect(sent).toMatchObject({
      release: 'test-release', environment: 'sentry-test', message: event.message,
      fingerprint: ['tutor-ucat-stem-picker-statement-timeout'],
      tags: { app: 'tutor-web', 'ucat.stem_picker.stage': 'continuation', 'ucat.stem_picker.published_only': false, 'ucat.stem_picker.outcome': '57014' },
      extra: { requested_size: 500, elapsed_ms: 8004 },
    });
    expect(JSON.stringify(sent)).not.toContain('private');
    expect(enabled?.beforeSend?.({ ...event, extra: { requested_size: 1001, elapsed_ms: 8004 } }, {})).toBeNull();
  });
  it('disables even feedback when the E2E/CI kill switch is set', () => {
    const options = initialize({ NEXT_PUBLIC_SENTRY_DISABLED: 'true', NEXT_PUBLIC_SENTRY_TEST_OPT_IN: 'true' });
    expect(options?.enabled).toBe(false);
    expect(options?.tracesSampleRate).toBe(0);
    expect(options?.sendClientReports).toBe(false);
  });
});

import type { ErrorEvent } from '@sentry/nextjs';
import type { QueryClient, QueryKey, QueryState } from '@tanstack/react-query';

export const timetableDiagnosticsEnabled =
  process.env.NEXT_PUBLIC_STUDENT_TIMETABLE_DIAGNOSTICS === 'true';

const eventTag = 'student_timetable.diagnostic';
const lifetimeMs = 30_000;
const endpoint = 'vstudent_operational_session_base';
const presence = ['unknown', 'present', 'absent'] as const;
const refreshOrder = ['unobserved', 'before_read', 'during_read'] as const;
const outcomes = ['retry_rendered', 'error_rendered'] as const;

type BrowserPresence = (typeof presence)[number];
type Evidence = {
  endpoint: typeof endpoint;
  status: number;
  browser_session: BrowserPresence;
  sdk_refresh: (typeof refreshOrder)[number];
  outcome: (typeof outcomes)[number];
};

type ReadFailure = Omit<Evidence, 'outcome'>;
type AuthObservation = { epoch: number; present: BrowserPresence; observedAt: number; refreshedAt?: number };
let auth: AuthObservation = { epoch: 0, present: 'unknown', observedAt: 0 };

/** Called from the existing SDK observer. Epochs are memory-only and never emitted. */
export function observeTimetableAuth(present: boolean | undefined, observation: 'boundary' | 'same_session_refresh') {
  const now = performance.now();
  auth = {
    epoch: observation === 'boundary' ? auth.epoch + 1 : auth.epoch,
    present: present === undefined ? 'unknown' : present ? 'present' : 'absent',
    observedAt: now,
    refreshedAt: observation === 'same_session_refresh' ? now : undefined,
  };
}

function failedStatus(status: unknown): status is number {
  return typeof status === 'number' && Number.isInteger(status) && (status === 0 || (status >= 400 && status <= 599));
}

export function isTimetableDiagnostic(event: { tags?: Record<string, unknown> }) {
  return event.tags?.[eventTag] === 'true';
}

function buildEvent(evidence: Evidence): ErrorEvent {
  return {
    type: undefined,
    level: 'info',
    message: 'Student timetable read diagnostic',
    fingerprint: ['student-timetable-read-diagnostic'],
    tags: { [eventTag]: 'true' },
    contexts: { student_timetable: evidence },
  };
}

/** Rebuild after SDK enrichment so account, request, replay and trace context cannot leave. */
export function sanitizeTimetableDiagnostic(event: ErrorEvent): ErrorEvent | null {
  const value = event.contexts?.student_timetable as Partial<Evidence> | undefined;
  if (!value || value.endpoint !== endpoint || !failedStatus(value.status) ||
    !value.browser_session || !presence.includes(value.browser_session) ||
    !value.sdk_refresh || !refreshOrder.includes(value.sdk_refresh) ||
    !value.outcome || !outcomes.includes(value.outcome)) return null;
  return {
    event_id: event.event_id,
    timestamp: event.timestamp,
    environment: event.environment,
    release: event.release,
    ...buildEvent({
      endpoint,
      status: value.status,
      browser_session: value.browser_session,
      sdk_refresh: value.sdk_refresh,
      outcome: value.outcome,
    }),
  };
}

let budgetStarted = 0;
let sent = 0;

export function createTimetableDiagnostic(queryKey: QueryKey, capture: (event: ErrorEvent) => unknown) {
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let epoch = 0;
  let deadline = 0;
  let current: { status?: number; failure?: ReadFailure } | undefined;
  let failed: ReadFailure | undefined;
  let committed: { state: QueryState; report: Evidence } | undefined;

  function dispose() {
    unsubscribe?.();
    unsubscribe = undefined;
    clearTimeout(timer);
    current = undefined;
    failed = undefined;
    committed = undefined;
  }

  function begin(client: QueryClient) {
    const startedAt = performance.now();
    const startingAuth = auth;
    if (unsubscribe && epoch !== startingAuth.epoch) dispose();
    if (!unsubscribe) {
      const cache = client.getQueryCache();
      const query = cache.find({ queryKey, exact: true });
      if (!query) return undefined;
      epoch = startingAuth.epoch;
      deadline = startedAt + lifetimeMs;
      timer = setTimeout(dispose, lifetimeMs);
      unsubscribe = cache.subscribe(event => {
        if (event.query !== query) return;
        if (event.type === 'removed') { dispose(); return; }
        if (event.type !== 'updated') return;
        const { action } = event;
        if (epoch !== auth.epoch || action.type === 'fetch' || action.type === 'setState') {
          dispose();
        } else if (action.type === 'failed') {
          failed = current?.failure;
          current = undefined;
        } else if (action.type === 'success' || action.type === 'error') {
          const failure = action.type === 'error' ? current?.failure : failed;
          const outcome = action.type === 'error' ? 'error_rendered' : 'retry_rendered';
          const readSucceeded = action.type === 'success' && !action.manual &&
            current?.status !== undefined && current.status >= 200 && current.status < 300;
          if (failure && (action.type === 'error' || readSucceeded)) {
            committed = { state: query.state, report: { ...failure, outcome } };
          } else {
            dispose();
          }
          current = undefined;
        }
      });
    }
    const read: NonNullable<typeof current> = {};
    current = read;
    return (status: number) => {
      if (current !== read || epoch !== auth.epoch || performance.now() >= deadline) return;
      read.status = status;
      if (!failedStatus(status)) return;
      const refresh = auth.refreshedAt;
      read.failure = {
        endpoint,
        status,
        browser_session: startedAt - startingAuth.observedAt <= lifetimeMs ? startingAuth.present : 'unknown',
        sdk_refresh: refresh === undefined || refresh < startedAt - lifetimeMs ? 'unobserved' :
          refresh > startedAt ? 'during_read' : 'before_read',
      };
    };
  }

  function rendered(state: QueryState | undefined, isError: boolean) {
    if (!committed || state !== committed.state || document.visibilityState !== 'visible') return;
    const { report } = committed;
    dispose();
    if (epoch !== auth.epoch || performance.now() >= deadline || isError !== (report.outcome === 'error_rendered')) return;
    const now = performance.now();
    if (now - budgetStarted >= 60_000) { budgetStarted = now; sent = 0; }
    if (sent >= 5) return;
    sent += 1;
    try { capture(buildEvent(report)); } catch { /* Diagnostics must not affect rendering. */ }
  }

  return { begin, rendered, dispose };
}

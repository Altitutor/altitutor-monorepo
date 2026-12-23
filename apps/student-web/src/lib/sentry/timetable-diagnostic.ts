import type { ErrorEvent, getClient } from '@sentry/nextjs';

export const timetableDiagnosticsEnabled =
  process.env.NEXT_PUBLIC_STUDENT_TIMETABLE_DIAGNOSTICS === 'true';

const lifetimeMs = 30_000;
type Presence = 'unknown' | 'present' | 'absent';
type Evidence = {
  status: number;
  browserSession: Presence;
  refreshOrder: 'unobserved' | 'before_read' | 'during_read';
};
type AuthObservation = { epoch: number; present: Presence; observedAt: number; refreshedAt?: number };
let auth: AuthObservation = { epoch: 0, present: 'unknown', observedAt: 0 };

/** Called from the existing SDK observer. Epochs are memory-only and never emitted. */
export function observeTimetableAuth(
  present: boolean | undefined, observation: 'boundary' | 'same_account_refresh' | 'same_account_notice',
) {
  const now = performance.now();
  auth = {
    epoch: observation === 'boundary' ? auth.epoch + 1 : auth.epoch,
    present: present === undefined ? 'unknown' : present ? 'present' : 'absent',
    observedAt: now,
    refreshedAt: observation === 'same_account_refresh' ? now :
      observation === 'same_account_notice' ? auth.refreshedAt : undefined,
  };
}

function failedStatus(status: number): boolean {
  return Number.isInteger(status) && (status === 0 || (status >= 400 && status <= 599));
}

let sink: ((evidence: Evidence) => void) | undefined;

export function setTimetableDiagnosticSink(capture: typeof sink) {
  sink = capture;
}

/** Send a minimal event through the configured SDK transport without its Replay error lifecycle. */
export function sendTimetableDiagnostic(client: NonNullable<ReturnType<typeof getClient>>, evidence: Evidence) {
  const { environment, release, tunnel, dsn } = client.getOptions();
  const id = crypto.randomUUID().replaceAll('-', '');
  const now = new Date();
  const event: ErrorEvent = {
    type: undefined,
    event_id: id,
    timestamp: now.getTime() / 1000,
    platform: 'javascript',
    environment,
    release,
    level: 'info',
    message: 'Student timetable read diagnostic',
    fingerprint: ['student-timetable-read-diagnostic'],
    tags: { 'student_timetable.diagnostic': 'true' },
    contexts: {
      student_timetable: {
        endpoint: 'vstudent_operational_session_base',
        status: evidence.status,
        browser_session: evidence.browserSession,
        sdk_refresh: evidence.refreshOrder,
        outcome: 'error_rendered',
      },
    },
  };
  // The SDK emits afterSendEvent for captureEvent/sendEvent, which would add this ID to Replay.
  void client.sendEnvelope([
    { event_id: id, sent_at: now.toISOString(), ...(tunnel && dsn ? { dsn } : {}) },
    [[{ type: 'event' }, event]],
  ]);
}

let budgetStarted = 0;
let sent = 0;

export function createTimetableDiagnostic() {
  let attachment: object | undefined;
  let attempt: object | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  // The query owns the thrown value. Only its identity is matched, never its contents.
  let failures = new WeakMap<object, { epoch: number; deadline: number; evidence: Evidence }>();

  function clear() {
    attempt = undefined;
    clearTimeout(expiry);
    failures = new WeakMap();
  }

  function attach() {
    const mounted = {};
    attachment = mounted;
    return () => {
      // Strict Mode immediately reattaches the same observer to the uncanceled request.
      queueMicrotask(() => {
        if (attachment !== mounted) return;
        attachment = undefined;
        clear();
      });
    };
  }

  function begin() {
    clear();
    const read = {};
    attempt = read;
    const startedAt = performance.now();
    const deadline = startedAt + lifetimeMs;
    const startingAuth = auth;
    expiry = setTimeout(clear, lifetimeMs);
    return (status: number, error: unknown) => {
      if (typeof error !== 'object' || error === null) return;
      if (attempt !== read || startingAuth.epoch !== auth.epoch || performance.now() >= deadline || !failedStatus(status)) return;
      const refresh = auth.refreshedAt;
      failures.set(error, { epoch: startingAuth.epoch, deadline, evidence: {
        status,
        browserSession: startedAt - startingAuth.observedAt <= lifetimeMs ? startingAuth.present : 'unknown',
        refreshOrder: refresh === undefined || refresh < startedAt - lifetimeMs ? 'unobserved' :
          refresh > startedAt ? 'during_read' : 'before_read',
      } });
    };
  }

  function rendered(error: unknown) {
    if (!attachment || !error || typeof error !== 'object' || document.visibilityState !== 'visible') return;
    const failure = failures.get(error);
    if (!failure) return;
    clear();
    const now = performance.now();
    if (!sink || failure.epoch !== auth.epoch || now >= failure.deadline) return;
    if (now - budgetStarted >= 60_000) { budgetStarted = now; sent = 0; }
    if (sent >= 5) return;
    sent += 1;
    try { sink(failure.evidence); } catch { /* Diagnostics must not affect rendering. */ }
  }

  return { begin, rendered, attach };
}

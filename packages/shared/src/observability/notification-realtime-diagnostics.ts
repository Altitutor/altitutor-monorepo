type NotificationApp = 'admin-web' | 'tutor-web';
type Failure = 'postgres_changes_error' | 'staff_filter_rejected';
type StaffFilterShape = 'uuid' | 'other';

const diagnosticMessage = 'Staff notification Realtime subscription failure';
const staffFilterError = /\binvalid column for filter\s+staff_id\b/i;
const uuidShape = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

interface DiagnosticEventCandidate {
  message?: string;
  event_id?: string;
  timestamp?: number;
  environment?: string;
  release?: string;
  tags?: Record<string, unknown>;
}

function diagnosticEvent(app: NotificationApp, failure: Failure, shape: StaffFilterShape) {
  return {
    type: undefined,
    message: diagnosticMessage,
    level: 'warning' as const,
    fingerprint: [diagnosticMessage, app, failure],
    tags: { app, 'notification.realtime.failure': failure, 'notification.realtime.staff_filter': shape },
  };
}

function isStaffFilterError(value: unknown): boolean {
  return typeof value === 'string' && staffFilterError.test(value);
}

/** Report each failure and filter shape once per app per page load. */
export function createNotificationRealtimeDiagnostics(
  app: NotificationApp,
  capture: (event: ReturnType<typeof diagnosticEvent>) => unknown,
) {
  const reported = new Set<string>();

  return (staffId: string) => {
    const shape = uuidShape.test(staffId) ? 'uuid' : 'other';

    function report(failure: Failure) {
      const key = `${failure}:${shape}`;
      if (reported.has(key)) return;
      reported.add(key);
      try {
        capture(diagnosticEvent(app, failure, shape));
      } catch {
        // Diagnostics must never affect subscription delivery or retries.
      }
    }

    return {
      onSystem(payload: { extension?: unknown; status?: unknown; message?: unknown }) {
        if (payload?.extension !== 'postgres_changes' || payload.status !== 'error') return;
        report(isStaffFilterError(payload.message) ? 'staff_filter_rejected' : 'postgres_changes_error');
      },
      onChannelStatus(status: string, error?: Error) {
        if (status !== 'CHANNEL_ERROR' && status !== 'SUBSCRIPTION_ERROR') return;
        const cause = error?.cause;
        if (isStaffFilterError(error?.message) ||
            isStaffFilterError(cause instanceof Error ? cause.message : cause)) {
          report('staff_filter_rejected');
        }
      },
    };
  };
}

/** Rebuild this event at the send boundary after Sentry has enriched it. */
export function sanitizeNotificationRealtimeEvent<T extends DiagnosticEventCandidate>(event: T) {
  if (event.message !== diagnosticMessage) return event;

  const app = event.tags?.app;
  const failure = event.tags?.['notification.realtime.failure'];
  const shape = event.tags?.['notification.realtime.staff_filter'];
  if (
    (app !== 'admin-web' && app !== 'tutor-web') ||
    (failure !== 'postgres_changes_error' && failure !== 'staff_filter_rejected') ||
    (shape !== 'uuid' && shape !== 'other')
  ) return null;

  return {
    ...diagnosticEvent(app, failure, shape),
    event_id: event.event_id,
    timestamp: event.timestamp,
    release: event.release,
    environment: event.environment,
  };
}

import type { ErrorEvent, getClient } from '@sentry/nextjs';

export function sendBrowserDiagnosticEnvelope(
  client: NonNullable<ReturnType<typeof getClient>>,
  diagnostic: Pick<ErrorEvent, 'message' | 'fingerprint' | 'tags' | 'contexts'>,
) {
  const { environment, release, tunnel, dsn } = client.getOptions();
  const id = crypto.randomUUID().replaceAll('-', '');
  const now = new Date();
  const event: ErrorEvent = {
    ...diagnostic,
    type: undefined,
    event_id: id,
    timestamp: now.getTime() / 1000,
    platform: 'javascript',
    environment,
    release,
    level: 'info',
  };
  // captureEvent/sendEvent would inherit scope and emit afterSendEvent to Replay.
  void Promise.resolve(client.sendEnvelope([
    { event_id: id, sent_at: now.toISOString(), ...(tunnel && dsn ? { dsn } : {}) },
    [[{ type: 'event' }, event]],
  ])).catch(() => undefined);
}

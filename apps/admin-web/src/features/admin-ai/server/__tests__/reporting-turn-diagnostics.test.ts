/** @jest-environment node */
import { sentryWebCompatibilityOptions } from '@altitutor/shared';
import * as Sentry from '@sentry/nextjs';
import { createReportingTurnDiagnostics, keepReportingTurnsThroughDedupe, sanitizeReportingTurnEvent } from '../reporting-turn-diagnostics';

it('ships each eligible reporting turn through the default SDK and keeps ordinary deduplication', async () => {
  jest.replaceProperty(process, 'env', { ...process.env, ADMIN_CHAT_REPORTING_DIAGNOSTICS: '1' });
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 23));
  const envelopes: string[] = [];
  Sentry.init({
    ...sentryWebCompatibilityOptions(),
    dsn: 'https://public@sentry.example/1',
    release: 'fixture-release',
    environment: 'fixture-environment',
    tracesSampleRate: 0.1,
    sendClientReports: false,
    integrations: keepReportingTurnsThroughDedupe,
    beforeSend: sanitizeReportingTurnEvent,
    transport: (options: Parameters<typeof Sentry.createTransport>[0]) => Sentry.createTransport(options, async ({ body }) => {
      envelopes.push(typeof body === 'string' ? body : Buffer.from(body).toString('utf8'));
      return { statusCode: 200 };
    }),
  });

  function finishTurn(stage: 'query' | 'audit') {
    Sentry.withIsolationScope((scope) => {
      scope.setUser({ id: 'synthetic-private-actor' });
      scope.setExtra('fixture', 'synthetic-private-context');
      scope.addBreadcrumb({ message: 'synthetic-private-breadcrumb' });
      scope.addAttachment({ filename: 'fixture.txt', data: 'synthetic-private-attachment' });
      const turn = createReportingTurnDiagnostics()!;
      turn.recordFailure(stage);
      turn.finish('completed', stage === 'query' ? 'saved' : 'failed');
    });
  }

  try {
    expect(Sentry.getClient()?.getIntegrationByName('Dedupe')).toBeDefined();
    Sentry.captureEvent({ message: 'Ordinary fixture event' });
    const stages = ['query', 'audit', 'audit', 'query', 'query', 'query', 'query', 'query', 'query', 'query'] as const;
    stages.forEach(finishTurn);
    finishTurn('audit'); // Eleventh affected turn in the same rate-limit window.
    Sentry.captureEvent({ message: 'Ordinary fixture event' });
    Sentry.captureEvent({ message: 'Different ordinary fixture event' });

    await Sentry.flush(1000);
    const readEnvelopes = () => envelopes.map((body) => body.split('\n').map((line) => JSON.parse(line)));
    const readEvents = () => readEnvelopes().filter(([, item]) => item.type === 'event');
    const readDiagnostics = () => readEvents().filter(([, , event]) => event.message === 'Admin chat reporting diagnostic');
    expect(readDiagnostics()).toHaveLength(10);
    expect(readEvents().map(([, , event]) => event.message).filter((message) => message !== 'Admin chat reporting diagnostic'))
      .toEqual(['Ordinary fixture event', 'Different ordinary fixture event']);

    clock.mockReturnValue(Date.UTC(2026, 11, 23, 0, 1));
    finishTurn('audit');
    await Sentry.flush(1000);
    expect(readDiagnostics()).toEqual([...stages, 'audit'].map((stage) => [
      { event_id: expect.stringMatching(/^[a-f0-9]{32}$/), sent_at: expect.any(String), sdk: expect.any(Object) },
      { type: 'event' },
      {
        event_id: expect.stringMatching(/^[a-f0-9]{32}$/),
        timestamp: expect.any(Number),
        release: 'fixture-release',
        environment: 'fixture-environment',
        message: 'Admin chat reporting diagnostic',
        level: 'info',
        contexts: { reporting_turn: {
          schema: 1,
          tool: 'query_admin_reporting',
          query_failed: stage === 'query',
          audit_failed: stage === 'audit',
          stream: 'completed',
          persistence: stage === 'query' ? 'saved' : 'failed',
        } },
        sdk: expect.any(Object),
      },
    ]));
    expect(JSON.stringify(readDiagnostics())).not.toMatch(/synthetic-private-|trace_id|fingerprint/);
  } finally {
    await Sentry.close(1000);
    jest.restoreAllMocks();
  }
});

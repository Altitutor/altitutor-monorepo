import * as Sentry from '@sentry/nextjs';
import { z } from 'zod';
import type { ReportingFailureStage } from '@/features/admin-mcp/server/register-tools';

const message = 'Admin chat reporting diagnostic';
const reportingTurn = z.object({
  schema: z.literal(1),
  tool: z.literal('query_admin_reporting'),
  query_failed: z.boolean(),
  audit_failed: z.boolean(),
  stream: z.enum(['completed', 'failed', 'aborted', 'cancelled', 'unknown']),
  persistence: z.enum(['not_attempted', 'saved', 'failed', 'proposal_saved']),
});
type ReportingTurn = z.infer<typeof reportingTurn>;
export type ReportingTurnPersistence = ReportingTurn['persistence'];
type SentryIntegration = ReturnType<typeof Sentry.getDefaultIntegrations>[number];

let windowStarted = 0;
let captures = 0;

export function keepReportingTurnsThroughDedupe(integrations: SentryIntegration[]) {
  return integrations.map((integration): SentryIntegration => {
    const { name, processEvent } = integration;
    if (name !== 'Dedupe' || !processEvent) return integration;

    return {
      ...integration,
      processEvent(event, hint, client) {
        // Dedupe runs before beforeSend and ignores the evidence when comparing messages.
        if (event.message === message && reportingTurn.safeParse(event.contexts?.reporting_turn).success) return event;
        return processEvent.call(integration, event, hint, client);
      },
    };
  });
}

export function sanitizeReportingTurnEvent(event: Sentry.ErrorEvent, hint: Sentry.EventHint): Sentry.ErrorEvent | null {
  if (event.message !== message) return event;
  const evidence = reportingTurn.safeParse(event.contexts?.reporting_turn);
  if (!evidence.success) return null;

  // Strip inherited context and attachments after SDK enrichment, right before transport.
  hint.attachments = [];
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    release: event.release,
    environment: event.environment,
    message,
    level: 'info',
    contexts: { reporting_turn: evidence.data },
  };
}

export function createReportingTurnDiagnostics() {
  if (process.env.ADMIN_CHAT_REPORTING_DIAGNOSTICS !== '1') return;

  let queryFailed = false;
  let auditFailed = false;

  return {
    recordFailure(stage: ReportingFailureStage) {
      if (stage === 'query') queryFailed = true;
      if (stage === 'audit') auditFailed = true;
    },
    finish(stream: ReportingTurn['stream'], persistence: ReportingTurnPersistence) {
      if (!queryFailed && !auditFailed) return;

      try {
        const client = Sentry.getClient();
        if (!client || client.getOptions().enabled === false) return;
        const now = Date.now();
        if (now - windowStarted >= 60000 || now < windowStarted) {
          windowStarted = now;
          captures = 0;
        }
        if (captures >= 10) return;
        captures++;

        // Pair the stages and terminal outcome in one event without carrying application identifiers.
        Sentry.captureEvent({
          message,
          level: 'info',
          contexts: { reporting_turn: {
            schema: 1,
            tool: 'query_admin_reporting',
            query_failed: queryFailed,
            audit_failed: auditFailed,
            stream,
            persistence,
          } },
        });
      } catch {
        // A diagnostic is best effort and must never interfere with the turn.
      }
    },
  };
}

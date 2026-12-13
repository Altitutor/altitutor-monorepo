import type { ErrorEvent, EventHint } from "@sentry/nextjs";

export const discardDiagnostic = {
  message: "UCAT section-set discard unconfirmed",
  fingerprint: "ucat-section-set-discard-unconfirmed",
  route: "/api/ucat/exam-attempts/discard",
};

export const discardAttemptKinds = ["set", "mock", "practice"] as const;
export const discardObservedStates = [
  "completed",
  "discarded",
  "expired",
  "mock_child",
  "still_eligible",
  "unavailable",
  "lookup_failed",
] as const;

export type DiscardObservedState = (typeof discardObservedStates)[number];

type SentryTag = NonNullable<ErrorEvent["tags"]>[string];

function allowTag(value: SentryTag, allowed: readonly string[]) {
  return typeof value === "string" && allowed.includes(value) ? value : undefined;
}

export function redactDiscardDiagnosticEvent(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent {
  if (event.fingerprint?.[0] !== discardDiagnostic.fingerprint) return event;

  const traceId = event.contexts?.trace?.trace_id;
  const spanId = event.contexts?.trace?.span_id;
  const kind = allowTag(event.tags?.attempt_kind, discardAttemptKinds);
  const state = allowTag(event.tags?.observed_state, discardObservedStates);
  // The SDK merges ambient scope data before beforeSend and sends hint
  // attachments separately. Retain only the diagnostic values and correlation.
  hint.attachments = [];
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: "node",
    release: event.release,
    environment: event.environment,
    level: "info",
    message: kind && state
      ? `${discardDiagnostic.message} (${kind}, ${state})`
      : discardDiagnostic.message,
    fingerprint: [discardDiagnostic.fingerprint],
    tags: {
      "api.route": discardDiagnostic.route,
      reported_surface: "section_set",
      attempt_kind: kind,
      observed_state: state,
    },
    contexts:
      traceId && /^[a-f0-9]{32}$/i.test(traceId) &&
      spanId && /^[a-f0-9]{16}$/i.test(spanId)
        ? { trace: { trace_id: traceId, span_id: spanId } }
        : undefined,
  };
}

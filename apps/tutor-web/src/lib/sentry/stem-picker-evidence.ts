import * as Sentry from "@sentry/nextjs";

const message = "Tutor UCAT stem picker statement timeout";
const outcome = "57014";
const maxElapsedMs = 60_000;
type PageStage = "first" | "continuation";

function timeoutEvent(stage: PageStage, publishedOnly: boolean, requestedSize: number, elapsedMs: number) {
  return {
    type: undefined,
    message,
    level: "warning" as const,
    fingerprint: ["tutor-ucat-stem-picker-statement-timeout"],
    tags: {
      app: "tutor-web",
      "ucat.stem_picker.stage": stage,
      "ucat.stem_picker.published_only": publishedOnly,
      "ucat.stem_picker.outcome": outcome,
    },
    extra: { requested_size: requestedSize, elapsed_ms: elapsedMs },
  };
}

export function reportStemPickerTimeout(stage: PageStage, publishedOnly: boolean, requestedSize: number, started: number) {
  try {
    const elapsedMs = Math.max(0, Math.min(maxElapsedMs, Math.round(performance.now() - started)));
    Sentry.captureEvent(timeoutEvent(stage, publishedOnly, requestedSize, elapsedMs));
  } catch {
    // Keep the original RPC error if telemetry fails.
  }
}

export function sanitizeStemPickerEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent | null {
  if (event.message !== message) return event;

  const stage = event.tags?.["ucat.stem_picker.stage"];
  const publishedOnly = event.tags?.["ucat.stem_picker.published_only"];
  const size = event.extra?.requested_size;
  const elapsedMs = event.extra?.elapsed_ms;
  if (
    (stage !== "first" && stage !== "continuation") ||
    typeof publishedOnly !== "boolean" ||
    typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > 1_000 ||
    typeof elapsedMs !== "number" || !Number.isInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > maxElapsedMs
  ) return null;

  // Rebuild after Sentry has attached ambient scope, breadcrumbs and request context.
  return {
    ...timeoutEvent(stage, publishedOnly, size, elapsedMs),
    event_id: event.event_id,
    timestamp: event.timestamp,
    release: event.release,
    environment: event.environment,
  };
}

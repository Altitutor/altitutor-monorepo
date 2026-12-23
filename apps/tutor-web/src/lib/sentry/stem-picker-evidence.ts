import * as Sentry from "@sentry/nextjs";
import type { PostgrestError } from "@supabase/supabase-js";

const message = "Tutor UCAT stem picker statement timeout";
const outcome = "57014";
const sdkTimeoutMarker = "Tutor UCAT stem picker timeout reported separately";
const sdkTimeoutCode = "ALTITUTOR_STEM_PICKER_TIMEOUT";
const stemPickerPath = "/rest/v1/rpc/tutor_ucat_list_stem_picker_catalog";
const maxElapsedMs = 60_000;
type PageStage = "first" | "continuation";

export function withStemPickerTimeoutMarker(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetcher(input, init);
    if (response.status !== 500 || init?.method !== "POST") return response;

    try {
      const url = input instanceof Request ? input.url : String(input);
      if (new URL(url).pathname !== stemPickerPath) return response;

      const original = await response.clone().text();
      const error: unknown = JSON.parse(original);
      if (!isStatementTimeout(error)) return response;

      // Sentry 11.10 copies only message, code and details from PostgREST errors.
      // Keep the original response in hint for the picker and give Sentry a fixed marker.
      const headers = new Headers(response.headers);
      headers.delete("content-length");
      headers.delete("content-encoding");
      return new Response(JSON.stringify({ code: sdkTimeoutCode, message: sdkTimeoutMarker, details: null, hint: original }), {
        status: response.status, statusText: response.statusText, headers,
      });
    } catch {
      return response;
    }
  };
}

function isStatementTimeout(error: unknown): error is PostgrestError {
  return typeof error === "object" && error !== null && "code" in error && error.code === outcome;
}

export function restoreStemPickerTimeoutError(error: PostgrestError): PostgrestError {
  if (error.code !== sdkTimeoutCode || error.message !== sdkTimeoutMarker || typeof error.hint !== "string") return error;
  try {
    const original: unknown = JSON.parse(error.hint);
    return isStatementTimeout(original) ? original : error;
  } catch {
    return error;
  }
}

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

export function sanitizeStemPickerEvent(event: Sentry.ErrorEvent, hint?: Sentry.EventHint): Sentry.ErrorEvent | null {
  // The wrapper only sets this marker on HTTP 500 / 57014 from the picker RPC.
  const original = hint?.originalException;
  if (
    original instanceof Error && "code" in original && original.code === sdkTimeoutCode &&
    event.exception?.values?.some(value =>
      value.mechanism?.type === "auto.db.supabase.postgres" && value.value === sdkTimeoutMarker
    )
  ) return null;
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

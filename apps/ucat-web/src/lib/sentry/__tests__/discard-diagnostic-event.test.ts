import type { ErrorEvent, EventHint } from "@sentry/nextjs";
import { redactDiscardDiagnosticEvent } from "../discard-diagnostic-event";

describe("discard diagnostic telemetry", () => {
  it("keeps only bounded values and removes ambient request data and attachments", () => {
    const event: ErrorEvent = {
      type: undefined,
      event_id: "b".repeat(32),
      timestamp: 1_797_000_000,
      message: "private-message",
      release: "release-under-test",
      environment: "sentry-test",
      fingerprint: ["ucat-section-set-discard-unconfirmed", "private-fingerprint"],
      tags: {
        attempt_kind: "set",
        observed_state: "mock_child",
        extra_tag: "private-tag",
      },
      request: {
        url: "https://example.invalid/sets/sections/2/private-id?token=private-token",
        headers: { Authorization: "private-auth" },
      },
      user: { email: "private-email@example.invalid" },
      extra: { details: "private-extra" },
      breadcrumbs: [{ message: "private-breadcrumb" }],
      contexts: {
        trace: { trace_id: "a".repeat(32), span_id: "c".repeat(16), data: { leaked: "private-span" } },
        custom: { token: "private-context" },
      },
      sdkProcessingMetadata: { dynamicSamplingContext: { transaction: "private-transaction" } },
    };
    const hint: EventHint = {
      attachments: [{ filename: "private-file", data: "private-contents" }],
    };

    expect(redactDiscardDiagnosticEvent(event, hint)).toEqual({
      type: undefined,
      event_id: "b".repeat(32),
      timestamp: 1_797_000_000,
      platform: "node",
      release: "release-under-test",
      environment: "sentry-test",
      level: "info",
      message: "UCAT section-set discard unconfirmed (set, mock_child)",
      fingerprint: ["ucat-section-set-discard-unconfirmed"],
      tags: {
        "api.route": "/api/ucat/exam-attempts/discard",
        reported_surface: "section_set",
        attempt_kind: "set",
        observed_state: "mock_child",
      },
      contexts: { trace: { trace_id: "a".repeat(32), span_id: "c".repeat(16) } },
    });
    expect(hint.attachments).toEqual([]);
  });

  it("omits unrecognized values and leaves other events alone", () => {
    const event: ErrorEvent = {
      type: undefined,
      tags: { attempt_kind: "private-kind", observed_state: "private-state" },
      contexts: { trace: { trace_id: "private-trace", span_id: "private-span" } },
    };
    const hint: EventHint = {};
    expect(redactDiscardDiagnosticEvent(event, hint)).toBe(event);

    const diagnostic = redactDiscardDiagnosticEvent(
      { ...event, fingerprint: ["ucat-section-set-discard-unconfirmed"] },
      hint,
    );
    expect(diagnostic.tags?.attempt_kind).toBeUndefined();
    expect(diagnostic.tags?.observed_state).toBeUndefined();
    expect(diagnostic.contexts).toBeUndefined();
    expect(JSON.stringify(diagnostic)).not.toContain("private-");
  });
});

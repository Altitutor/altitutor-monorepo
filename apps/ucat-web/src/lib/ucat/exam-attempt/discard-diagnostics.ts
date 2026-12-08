import type { Database } from "@altitutor/shared";
import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import {
  discardDiagnostic,
  type DiscardObservedState,
} from "@/lib/sentry/discard-diagnostic-event";
import type { ExamAttemptKind } from "./types";

const sectionSetPath = /^\/sets\/sections\/[1-4]\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/?$/i;
const attemptTables = {
  mock: "student_ucat_mock_attempts",
  practice: "student_practice_sessions",
} as const;
const stateColumns = "completed_at, discarded_at, expired_at";

async function observeDiscardTarget(
  admin: SupabaseClient<Database>,
  studentId: string,
  kind: ExamAttemptKind,
  attemptId: string,
): Promise<DiscardObservedState> {
  try {
    return await Sentry.withScope(async (scope) => {
      // Suppress auto-captures and spans from the optional database read.
      scope.addEventProcessor(() => null);
      const signal = AbortSignal.timeout(1000);
      const { data, error } = await Sentry.suppressTracing(async () =>
        (
          kind === "set"
            ? admin.from("student_question_set_attempts").select(
                `${stateColumns}, student_ucat_mock_attempt_id`,
              )
            : admin.from(attemptTables[kind]).select(stateColumns)
        )
          .eq("id", attemptId)
          .eq("student_id", studentId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (error) return "lookup_failed";
      // This read follows the RPC, so the row may have changed in between.
      if (!data) return "unavailable";
      if (data.completed_at) return "completed";
      if (data.discarded_at) return "discarded";
      if (data.expired_at) return "expired";
      if ("student_ucat_mock_attempt_id" in data && data.student_ucat_mock_attempt_id)
        return "mock_child";
      return "still_eligible";
    });
  } catch {
    return "lookup_failed";
  }
}

export function scheduleDiscardDiagnostic(
  admin: SupabaseClient<Database>,
  referer: string | null,
  studentId: string,
  kind: ExamAttemptKind,
  attemptId: string,
) {
  try {
    const client = Sentry.getClient();
    if (!client || client.getOptions().enabled === false || !referer) return;
    if (!sectionSetPath.test(new URL(referer).pathname)) return;
    after(async () => {
      try {
        const state = await observeDiscardTarget(admin, studentId, kind, attemptId);
        // Keep distinct observations through SDK deduplication in one issue.
        Sentry.captureMessage(
          `${discardDiagnostic.message} (${kind}, ${state})`,
          {
            level: "info",
            fingerprint: [discardDiagnostic.fingerprint],
            tags: { attempt_kind: kind, observed_state: state },
          },
        );
        await Sentry.flush(1000);
      } catch {
        // A failed telemetry sink must not affect discard or its response.
      }
    });
  } catch {
    // Optional telemetry also fails closed if scheduling is unavailable.
  }
}

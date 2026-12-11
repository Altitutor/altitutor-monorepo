import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { getClient } from "@sentry/nextjs";

export type SyncStage = "provider" | "page_apply" | "cursor_reset" | "schedule";
export type SyncOutcome =
  | "failed"
  | "retry_marker_failed"
  | "advanced"
  | "unchanged"
  | "conflict"
  | "reset"
  | "absent"
  | "deferred"
  | "omitted"
  | "pass_failed";

export type SyncWorkerStop = "exhausted" | "budget" | "failed";

export function classifyUnvisitedRetry(
  present: boolean,
  queued: boolean,
  stops: SyncWorkerStop[],
): SyncOutcome {
  if (!present) return "absent";
  if (queued && stops.includes("budget")) return "deferred";
  if (!queued && stops.includes("exhausted")) return "omitted";
  return stops.includes("failed") ? "pass_failed" : "omitted";
}

// Reserve the last of 20 records for a single truncation marker.
const maxFolderRecords = 19;

function httpStatus(status?: number) {
  return status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : null;
}

/** DEV-607. Remove after the first discriminating capture or 30 days enabled. */
export function createSyncDiagnostics() {
  try {
    const key = process.env.EMAIL_SYNC_DIAGNOSTIC_KEY;
    if (!key || !/^[0-9a-f]{64}$/.test(key)) return;
    const release = process.env.VERCEL_GIT_COMMIT_SHA ?? getClient()?.getOptions().release;
    if (!release || !/^[0-9a-f]{40}$/.test(release)) return;

    const signingKey = Buffer.from(key, "hex");
    const pass = randomUUID();
    let emitted = 0;
    return (
      folderId: string,
      stage: SyncStage,
      outcome: SyncOutcome,
      status?: number,
      retryMarkerStatus?: number,
    ) => {
      if (emitted > maxFolderRecords) return;
      emitted++;
      const envelope = {
        event: "admin_mailbox_sync_retry",
        version: 1,
        release,
        pass,
      };
      try {
        const record = emitted > maxFolderRecords
          ? { ...envelope, stage: "pass", outcome: "truncated" }
          : {
              ...envelope,
              folder: createHmac("sha256", signingKey)
                .update("admin-mailbox-sync:")
                .update(folderId)
                .digest("hex")
                .slice(0, 24),
              stage,
              outcome,
              http_status: httpStatus(status),
              ...(outcome === "retry_marker_failed"
                ? { retry_marker_http_status: httpStatus(retryMarkerStatus) }
                : {}),
            };
        // eslint-disable-next-line no-console -- opt-in structured runtime telemetry
        console.info(JSON.stringify(record));
      } catch {
        // Diagnostic capture must not affect mailbox synchronization.
      }
    };
  } catch {
    // Sync remains available when release lookup or diagnostic setup fails.
  }
}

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
  | "pass_failed";

const maxRecordsPerPass = 20;

/** DEV-607. Remove after the first discriminating capture or 30 days enabled. */
export function createSyncDiagnostics() {
  const key = process.env.EMAIL_SYNC_DIAGNOSTIC_KEY;
  if (!key || !/^[0-9a-f]{64}$/.test(key)) return;
  const release = process.env.VERCEL_GIT_COMMIT_SHA ?? getClient()?.getOptions().release;
  if (!release || !/^[0-9a-f]{40}$/.test(release)) return;

  const signingKey = Buffer.from(key, "hex");
  const pass = randomUUID();
  let emitted = 0;
  return (folderId: string, stage: SyncStage, outcome: SyncOutcome, status?: number) => {
    if (emitted >= maxRecordsPerPass) return;
    emitted++;
    try {
      const folder = createHmac("sha256", signingKey)
        .update("admin-mailbox-sync:")
        .update(folderId)
        .digest("hex")
        .slice(0, 24);
      // eslint-disable-next-line no-console -- opt-in structured runtime telemetry
      console.info(JSON.stringify({
        event: "admin_mailbox_sync_retry",
        version: 1,
        release,
        pass,
        folder,
        stage,
        outcome,
        http_status: status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
          ? status
          : null,
      }));
    } catch {
      // Diagnostic capture must not affect mailbox synchronization.
    }
  };
}

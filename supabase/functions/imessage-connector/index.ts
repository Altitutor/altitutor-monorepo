import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serveWithSentry } from "../_shared/sentry.ts";
import { createSupabaseClient } from "../_shared/supabase.ts";
import {
  authenticateBearer,
  firstString,
  isRecord,
} from "../_shared/imessage.ts";
import {
  connectorOutcome,
  normalizeCompletionResult,
  normalizeHeartbeatStatus,
} from "../_shared/imessage-connector.ts";
import { issueConnectorRealtimeSession } from "../_shared/imessage-connector-realtime.ts";

type ConnectorAction =
  | "claim"
  | "complete"
  | "renew"
  | "heartbeat"
  | "realtime_session";

function optionalGeneration(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error("claimGeneration must be a non-negative integer");
  }
  return value;
}

function safeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9._:-]{1,100}$/.test(trimmed) ? trimmed : null;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function connectorAction(value: unknown): ConnectorAction {
  if (
    value === "claim" ||
    value === "complete" ||
    value === "renew" ||
    value === "heartbeat" ||
    value === "realtime_session"
  ) {
    return value;
  }
  throw new Error(
    "action must be claim, complete, renew, heartbeat, or realtime_session",
  );
}

serveWithSentry("imessage-connector", async (request: Request, sentry) => {
  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405);
  }
  const secret = Deno.env.get("CONNECTOR_SECRET") ??
    Deno.env.get("IMESSAGE_WEBHOOK_SECRET") ??
    "";
  if (!secret) {
    return json({ error: "connector authentication is not configured" }, 503);
  }
  if (!authenticateBearer(request.headers.get("Authorization"), secret)) {
    return json({ error: "unauthorized" }, 401);
  }

  try {
    const body: unknown = await request.json();
    if (!isRecord(body)) return json({ error: "body must be an object" }, 400);
    const action = connectorAction(body.action);
    const connectorId = firstString(body.connectorId);
    if (!connectorId || !/^[A-Za-z0-9._-]{1,100}$/.test(connectorId)) {
      return json({ error: "valid connectorId required" }, 400);
    }
    const supabase = createSupabaseClient();

    switch (action) {
      case "claim": {
        const limit = typeof body.limit === "number"
          ? Math.trunc(body.limit)
          : 10;
        if (limit < 1 || limit > 100) {
          return json({ error: "limit must be between 1 and 100" }, 400);
        }
        const { data, error } = await supabase.rpc("claim_imessage_commands", {
          p_connector_id: connectorId,
          p_limit: limit,
        });
        if (error) throw error;
        return json({ commands: data ?? [] });
      }
      case "complete": {
        const commandId = firstString(body.commandId);
        const outcome = connectorOutcome(body.outcome) ??
          connectorOutcome(body.status);
        if (!commandId || !outcome) {
          return json({
            error:
              "commandId and outcome (succeeded, failed, or ambiguous) required",
          }, 400);
        }
        const result = normalizeCompletionResult(body.result);
        const claimGeneration = optionalGeneration(body.claimGeneration);
        const { data, error } = await supabase.rpc(
          "report_imessage_command",
          {
            p_command_id: commandId,
            p_connector_id: connectorId,
            p_status: outcome,
            p_result: result,
            p_error: firstString(body.error),
            p_claim_generation: claimGeneration,
          },
        );
        if (error) throw error;
        const report = isRecord(data) ? data : {};
        return json({
          disposition: firstString(report.disposition) ?? "unresolved",
          commandId: firstString(report.commandId) ?? commandId,
          status: firstString(report.status) ?? outcome,
          command: report.command ?? null,
        });
      }
      case "renew": {
        const commandId = firstString(body.commandId);
        const claimGeneration = optionalGeneration(body.claimGeneration);
        if (!commandId || claimGeneration == null) {
          return json({
            error: "commandId and claimGeneration required",
          }, 400);
        }
        const { data, error } = await supabase.rpc(
          "renew_imessage_command_claim",
          {
            p_command_id: commandId,
            p_connector_id: connectorId,
            p_claim_generation: claimGeneration,
          },
        );
        if (error) throw error;
        const renewal = isRecord(data) ? data : {};
        return json({
          disposition: firstString(renewal.disposition) ?? "unresolved",
          commandId,
        });
      }
      case "heartbeat": {
        const heartbeat = normalizeHeartbeatStatus(body.status);
        const { data, error } = await supabase.rpc(
          "heartbeat_imessage_connector",
          {
            p_connector_id: connectorId,
            p_status: heartbeat.status,
            p_app_version: safeLabel(body.build),
            p_host_label: null,
            p_capabilities: heartbeat.capabilities,
            p_metrics: heartbeat.metrics,
            p_last_error_code: safeLabel(body.deliveryErrorCode),
          },
        );
        if (error) throw error;
        return json({
          connectorId,
          status: heartbeat.status,
          connector: data,
        });
      }
      case "realtime_session": {
        const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
        const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
        if (!supabaseUrl || !anonKey) {
          return json({
            error: "SUPABASE_URL and SUPABASE_ANON_KEY required for realtime_session",
          }, 503);
        }
        const session = await issueConnectorRealtimeSession({
          admin: supabase,
          connectorId,
          secret,
          supabaseUrl,
          anonKey,
        });
        return json({
          connectorId,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          expiresAt: session.expiresAt,
          expiresIn: session.expiresIn,
          topic: session.topic,
          supabaseUrl: session.supabaseUrl,
          anonKey: session.anonKey,
        });
      }
      default: {
        const exhaustive: never = action;
        return exhaustive;
      }
    }
  } catch (error: unknown) {
    sentry.captureException(error);
    console.error("[imessage-connector] request failed", error);
    return json({
      error: error instanceof Error ? error.message : "internal error",
    }, 500);
  }
});

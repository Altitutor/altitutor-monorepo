import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { serveWithSentry } from "../_shared/sentry.ts";
import { createSupabaseClient } from "../_shared/supabase.ts";
import {
  loadMessageSendData,
  updateMessageStatus,
} from "../_shared/messages.ts";

type SendBody = { messageId: string };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

async function authorize(request: Request): Promise<{ status: number; staffRequest?: boolean }> {
  const scheduledCredential = request.headers.get("x-scheduled-text-dispatch") ?? request.headers.get("x-staff-sms-dispatch");
  if (scheduledCredential !== null) {
    const secret = Deno.env.get("SCHEDULED_TEXT_DISPATCH_SECRET");
    return { status: secret && scheduledCredential === secret ? 200 : 401 };
  }
  const token = /^Bearer (.+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceKey && (token === serviceKey || request.headers.get("apikey") === serviceKey)) return { status: 200 };
  if (!token) return { status: 401 };
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) return { status: 503 };

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.rpc("is_adminstaff_active");
  return !error && data === true ? { status: 200, staffRequest: true } : { status: 403 };
}

class TwilioSendError extends Error {
  constructor(message: string, readonly code: number | null, readonly confirmed = true) {
    super(message);
  }
}

class RecoveryOutcomeUnknownError extends Error {}
class ReviewedRouteChangedError extends Error {}

// ========================
// TWILIO HANDLER
// ========================

async function callTwilioSend(
  to: string,
  body: string,
  from?: string,
  messagingServiceSid?: string,
  statusCallback?: string,
  pinSender = false,
) {
  const accountSidRaw = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
  const authTokenRaw = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
  const apiKeySidRaw = Deno.env.get("TWILIO_API_KEY_SID") || "";
  const apiKeySecretRaw = Deno.env.get("TWILIO_API_KEY_SECRET") || "";

  const accountSid = accountSidRaw.trim();
  const authToken = authTokenRaw.trim();
  const apiKeySid = apiKeySidRaw.trim();
  const apiKeySecret = apiKeySecretRaw.trim();

  if (!accountSid) {
    throw new TwilioSendError("Twilio credentials missing (TWILIO_ACCOUNT_SID)", null);
  }

  const basicUser = apiKeySid || accountSid;
  const basicPass = apiKeySid ? apiKeySecret : authToken;
  if (!basicUser || !basicPass) {
    throw new TwilioSendError("Twilio credentials missing (username/password)", null);
  }

  const url =
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
  const form = new URLSearchParams();
  form.set("To", to);
  form.set("Body", body);
  if (statusCallback) form.set("StatusCallback", statusCallback);
  if (messagingServiceSid) {
    form.set("MessagingServiceSid", messagingServiceSid);
  }
  if (from && (!messagingServiceSid || pinSender)) {
    form.set("From", from);
  }

  console.log("[send-message] Twilio request", {
    to,
    usingMessagingService: !!messagingServiceSid,
    from: from || null,
    hasStatusCallback: !!statusCallback,
    authMode: apiKeySid ? "API_KEY" : "ACCOUNT",
    accountSidSuffix: accountSid.slice(-6),
  });

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": "Basic " + btoa(`${basicUser}:${basicPass}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  const json = await res.json();
  if (!res.ok) {
    console.error("[send-message] Twilio error", { status: res.status, json });
    throw new TwilioSendError(
      json?.message || "Twilio send error",
      Number.isInteger(json?.code) ? json.code : null,
      res.status >= 400 && res.status < 500 && res.status !== 408,
    );
  }

  console.log("[send-message] Twilio success", {
    sid: json?.sid,
    status: json?.status,
  });
  return json; // includes sid, status, etc.
}

async function handleTwilio(
  supabase: ReturnType<typeof createSupabaseClient>,
  data: Awaited<ReturnType<typeof loadMessageSendData>>,
  messageId: string,
  staffRequest: boolean,
  reviewedSenderAddress: string | undefined,
  onClaim: () => void,
) {
  const { message, contact, ownedNumber } = data;
  const staffRetry = message.staff_retry_provider === "TWILIO";
  const immediateStaffSend = !message.scheduled_at && (staffRequest || Boolean(message.created_by_staff_id));
  const reviewedAgentDraft = !staffRetry && Boolean(message.admin_agent_draft_recipient);
  const ordinaryScheduledText = !staffRetry && !reviewedAgentDraft && Boolean(message.scheduled_at);
  const callback = staffRetry ? { parameter: "staffRetryId", rpc: "record_staff_sms_retry_status" } :
    reviewedAgentDraft ? { parameter: "agentSmsId", rpc: "record_admin_agent_sms_status" } :
    ordinaryScheduledText ? { parameter: "scheduledSmsId", rpc: "record_scheduled_sms_status" } : null;
  const destination = staffRetry || reviewedAgentDraft ? message.to_number_e164 : contact?.phone_e164;

  if (!destination) {
    throw new Error("Contact phone number not found");
  }

  const { data: sendClaim, error: claimError } = await supabase.rpc(
    "claim_automation_message_send",
    { p_message_id: messageId, p_destination: destination },
  );
  if (reviewedAgentDraft && claimError?.code === "PT409") {
    throw new ReviewedRouteChangedError(claimError.message);
  }
  if (claimError) throw claimError;
  if (sendClaim?.blocked) {
    throw new TwilioSendError("Destination rejected (21211); staff recovery required", 21211);
  }
  if (sendClaim?.dispatch !== true) return { success: true, queued: true };
  onClaim();
  // Retain the actual attempted destination even when the provider rejects it.
  const { error: destinationError } = await supabase.from("messages")
    .update({ to_number_e164: destination }).eq("id", messageId);
  if (destinationError) throw destinationError;

  // Determine from value based on sender type
  const fromValue = staffRetry ? message.staff_retry_sender_address : reviewedSenderAddress ??
    (ownedNumber.sender_type === "ALPHANUMERIC" ? ownedNumber.alphanumeric_sender_id : ownedNumber.phone_e164);

  console.log("[send-message] Handling Twilio", {
    to: destination,
    sender_type: ownedNumber.sender_type,
    from: fromValue,
    messaging_service_sid: ownedNumber.messaging_service_sid || null,
  });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const defaultCallback = new URL("/functions/v1/twilio-status", supabaseUrl);
  const callbackOverride = Deno.env.get("TWILIO_PUBLIC_URL_STATUS") || Deno.env.get("TWILIO_PUBLIC_URL");
  const statusCallback = new URL((callback && callbackOverride) || defaultCallback.href);
  if (callback) statusCallback.searchParams.set(callback.parameter, messageId);

  try {
    const tw = await callTwilioSend(
      destination, message.body, fromValue || undefined,
      ownedNumber.messaging_service_sid || undefined, statusCallback.toString(),
      staffRetry || Boolean(message.admin_agent_draft_recipient),
    );
    const reportedSender = typeof tw.from === "string" ? tw.from : null;
    const serviceSid = typeof tw.messaging_service_sid === "string" ? tw.messaging_service_sid : ownedNumber.messaging_service_sid;
    if (callback) {
      const { data: recorded, error } = await supabase.rpc(callback.rpc, {
        p_message_id: messageId, p_sid: tw.sid, p_status: "SENDING",
        p_from: reportedSender, p_messaging_service_sid: serviceSid,
      });
      if (error || !recorded) throw new RecoveryOutcomeUnknownError("Could not record the provider acknowledgement.");
    } else {
      await updateMessageStatus(supabase, messageId, "SENDING", {
        message_sid: tw.sid,
        messaging_service_sid: serviceSid,
        twilio_reported_sender_address: reportedSender,
        sent_at: new Date().toISOString(),
        from_number_e164: reportedSender?.startsWith("+") ? reportedSender : ownedNumber.sender_type === "PHONE" ? ownedNumber.phone_e164 : null,
        to_number_e164: destination,
      });
    }

    return { success: true, sid: tw.sid };
  } catch (error) {
    if ((sendClaim?.recovery || message.scheduled_at || staffRetry || immediateStaffSend) &&
      (!(error instanceof TwilioSendError) || !error.confirmed)) {
      throw new RecoveryOutcomeUnknownError(
        "Recovery outcome unconfirmed. Reconcile the provider outcome before sending again.",
      );
    }
    throw error;
  }
}

// ========================
// IMESSAGE HANDLER
// ========================

async function handleIMessage(
  supabase: ReturnType<typeof createSupabaseClient>,
  data: Awaited<ReturnType<typeof loadMessageSendData>>,
  messageId: string,
) {
  const { conversation, contact, ownedNumber } = data;

  if (ownedNumber.provider !== "IMESSAGE") {
    throw new Error("Owned number is not an iMessage number");
  }

  if (conversation.is_group_chat) {
    if (!conversation.group_chat_id) {
      throw new Error("Group chat conversation missing group_chat_id");
    }
  } else {
    if (!conversation.contact_id || !contact?.phone_e164 && !contact?.email) {
      throw new Error("Contact has no phone or email");
    }
  }

  const { data: command, error } = await supabase.rpc(
    "ensure_imessage_send_command",
    {
      p_message_id: messageId,
    },
  );
  if (error) throw error;

  return {
    success: true,
    queued: true,
    commandId: (command as { id?: string } | null)?.id,
    messageId,
  };
}

// ========================
// MAIN HANDLER
// ========================

serveWithSentry("send-message", async (req: Request, sentry) => {
  if (req.method === "OPTIONS") {
    const acrh = req.headers.get("access-control-request-headers") || "";
    const requestHeaders = (
      acrh ||
      "authorization, x-client-info, apikey, content-type, x-supabase-authorization"
    ).toLowerCase();
    console.log("[send-message] CORS preflight", { acrh });
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": requestHeaders,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin, Access-Control-Request-Headers",
      },
    });
  }

  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { headers: cors, status: 405 });

  let messageId: string | undefined;
  let claimedFailureStatuses: string[] | undefined;
  let wonDispatch = false;
  const scheduledRequest = req.headers.has("x-scheduled-text-dispatch");
  const staffSmsRequest = req.headers.has("x-staff-sms-dispatch");

  try {
    const access = await authorize(req);
    if (access.status !== 200) {
      return Response.json({ error: "Send not authorized" }, { headers: cors, status: access.status });
    }
    const body = (await req.json()) as SendBody;
    messageId = body.messageId;
    console.log("[send-message] Entry", { messageId });

    if (!messageId) {
      return new Response(
        JSON.stringify({ error: "messageId required" }),
        {
          status: 400,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers":
              "content-type, authorization, x-client-info, apikey",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
          },
        },
      );
    }

    const supabase = createSupabaseClient();

    // Load all required data
    const data = await loadMessageSendData(supabase, messageId);
    const approval = data.message.admin_agent_draft_recipient as { senderRoute?: { provider?: string; address?: string } } | null;
    const reviewedProvider = approval?.senderRoute?.provider;
    const queuedAgentText = !data.message.scheduled_at && reviewedProvider === "TWILIO";
    if (scheduledRequest && !data.message.scheduled_at && !queuedAgentText) {
      return Response.json({ error: "Scheduled text required" }, { headers: cors, status: 403 });
    }
    if (staffSmsRequest && data.message.staff_retry_provider !== "TWILIO") {
      return Response.json({ error: "Staff SMS retry required" }, { headers: cors, status: 403 });
    }
    console.log("[send-message] Loaded data", {
      messageId: data.message.id,
      conversationId: data.conversation.id,
      provider: data.ownedNumber.provider,
      isGroupChat: data.conversation.is_group_chat,
    });

    const provider = data.ownedNumber.provider;
    if (queuedAgentText && provider !== reviewedProvider) {
      const { error } = await supabase.from("messages").update({
        status: "FAILED",
        error_message: "The reviewed sender provider changed. Prepare a fresh draft.",
        status_updated_at: new Date().toISOString(),
      }).eq("id", messageId).is("scheduled_at", null).is("message_sid", null).eq("status", "QUEUED");
      if (error) throw error;
      return Response.json({ error: "The reviewed sender provider changed." }, { headers: cors, status: 409 });
    }
    if (data.message.staff_retry_provider) {
      // A linked iMessage retry was queued transactionally with its attachments.
      // An SMS retry has a single dispatch claim even if HTTP is retried.
      const claim = data.message.staff_retry_provider === "TWILIO"
        ? await supabase.rpc("claim_staff_sms_retry", { p_message_id: messageId })
        : null;
      if (claim?.error) throw claim.error;
      if (!claim?.data) return Response.json({ success: true, queued: true }, { headers: cors });
      claimedFailureStatuses = ["SENDING", "QUEUED"];
    }
    if (data.message.scheduled_at) {
      // Repeated cron requests and simultaneous invocations must claim the same
      // message only once, and only after its scheduled time.
      const now = new Date().toISOString();
      const { data: claimed, error } = await supabase.from("messages")
        .update({ status: "SENDING", status_updated_at: now })
        .eq("id", messageId)
        .eq("status", "SCHEDULED")
        .lte("scheduled_at", now)
        .select("id");
      if (error) throw error;
      if (!claimed?.length) return Response.json({ success: true, queued: true }, {
        headers: cors,
      });
      claimedFailureStatuses = ["SENDING"];

      if (reviewedProvider && reviewedProvider !== provider) throw new Error("The reviewed sender provider changed.");
      const address = data.message.to_number_e164;
      const matchesAppleId = provider === "IMESSAGE" && Boolean(address?.trim() &&
        address.trim().toLowerCase() === data.contact?.email?.trim().toLowerCase());
      if (data.contact?.is_opted_out || (data.conversation.is_group_chat
          ? address !== data.conversation.group_chat_id
          : address !== data.contact?.phone_e164 && !matchesAppleId)) {
        throw new Error("The scheduled recipient changed or opted out. Review the recipient before sending.");
      }
    }
    let result: {
      success: boolean;
      sid?: string;
      messageId?: string;
      queued?: boolean;
      commandId?: string;
    };

    switch (provider) {
      case "IMESSAGE":
        result = await handleIMessage(supabase, data, messageId);
        wonDispatch = true;
        break;
      case "TWILIO":
        result = await handleTwilio(supabase, data, messageId, access.staffRequest === true,
          approval?.senderRoute?.address, () => {
            claimedFailureStatuses ??= queuedAgentText ? ["SENDING"] : ["SENDING", "QUEUED"];
            wonDispatch = true;
          });
        break;
      default: {
        const exhaustive: never = provider;
        throw new Error(
          `Unsupported or missing messaging provider: ${String(exhaustive)}`,
        );
      }
    }

    // Agent SMS acknowledgements and signed callbacks own assignment cleanup.
    if (wonDispatch && data.message.scheduled_at && reviewedProvider !== "TWILIO" && data.message.created_by_staff_id) {
      const { error } = await supabase.from("conversations")
        .update({ assigned_staff_id: null })
        .eq("id", data.conversation.id)
        .eq("assigned_staff_id", data.message.created_by_staff_id);
      if (error) console.warn("[send-message] Could not clear assignment after scheduled send", error);
    }

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers":
          "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin, Access-Control-Request-Headers",
      },
    });
  } catch (e: unknown) {
    sentry.captureException(e);
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[send-message] Error", msg);

    // Agent, scheduled and Staff retry rows keep their own pre-claim recovery paths.
    // A later provider acknowledgement takes precedence over this attempt's error.
    const pendingStatuses = claimedFailureStatuses ?? (e instanceof ReviewedRouteChangedError ? ["QUEUED"] : undefined);
    const ordinaryUnclaimedSend = !pendingStatuses && !scheduledRequest && !staffSmsRequest;
    if (messageId && (pendingStatuses || ordinaryUnclaimedSend)) {
      try {
        const supabase = createSupabaseClient();
        let failedAttempt = supabase.from("messages").update({
          status: e instanceof RecoveryOutcomeUnknownError ? "AMBIGUOUS" : "FAILED",
          status_updated_at: new Date().toISOString(), error_message: msg,
          ...(e instanceof TwilioSendError ? { error_code: e.code } : {}),
        }).eq("id", messageId).is("message_sid", null).in("status", pendingStatuses ?? ["QUEUED"]);
        if (ordinaryUnclaimedSend) {
          failedAttempt = failedAttempt.is("scheduled_at", null).is("staff_retry_provider", null)
            .is("admin_agent_draft_recipient", null);
        }
        const { error } = await failedAttempt;
        if (error) throw error;
      } catch (updateErr) {
        console.error("[send-message] Failed to update message status", updateErr);
      }
    }

    return new Response(JSON.stringify({ error: msg || "Unknown error" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers":
          "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Vary": "Origin, Access-Control-Request-Headers",
      },
    });
  }
});

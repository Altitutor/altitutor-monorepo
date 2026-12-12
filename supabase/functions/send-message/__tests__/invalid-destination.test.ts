// Throwaway incident reproduction: external persistence/provider boundaries only.
// No listener, remote DB, provider request, real phone, content or credential.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { assertEquals } from "jsr:@std/assert";
import { processExecution } from "../../activity-processor/execution.ts";

type Row = Record<string, unknown>;
type Handler = (request: Request) => Response | Promise<Response>;
let sendHandler: Handler | undefined;
Object.defineProperty(Deno, "serve", {
  value: (handler: Handler) => {
    sendHandler = handler;
    return {};
  },
});
for (
  const [name, value] of Object.entries({
    SENTRY_DISABLED: "true",
    SENTRY_DSN: "",
    SENTRY_TEST_OPT_IN: "false",
    SUPABASE_URL: "http://synthetic.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-key",
    SUPABASE_ANON_KEY: "synthetic-anon-key",
    TWILIO_ACCOUNT_SID: "ACsynthetic",
    TWILIO_AUTH_TOKEN: "synthetic-token",
    TWILIO_API_KEY_SID: "",
    TWILIO_API_KEY_SECRET: "",
  })
) Deno.env.set(name, value);
await import("../index.ts");
if (!sendHandler) {
  throw new Error("send-message did not register its real handler");
}

function fixture(
  rejectedRecipients: number,
  providerCode = 21211,
  options: { recovery?: boolean; loseProviderResponse?: boolean; stripWorkerBearer?: boolean; rejectWorkerKey?: boolean; allowStaff?: boolean } = {},
) {
  const db: Record<string, Row[]> = {
    automation_executions: [{
      id: "execution",
      rule_id: "rule",
      domain_event_id: "event",
      status: "PENDING",
      attempt_count: 0,
    }],
    automation_rules: [{ id: "rule", enabled: true, conditions: {} }],
    automation_actions: [{
      id: "action",
      rule_id: "rule",
      order_index: 0,
      action_type: "SEND_MESSAGE",
      action_config: {
        message_content: "Synthetic notice",
        recipients: { type: "student_and_parents" },
        owned_number_id: "sender",
      },
    }],
    domain_events: [{
      id: "event",
      event_name: "student.created",
      subject_type: "student",
      subject_id: "student",
      payload: {},
    }],
    domain_event_entities: [{
      domain_event_id: "event",
      entity_type: "student",
      entity_id: "student",
      role: "subject",
    }],
    students: [{
      id: "student",
      first_name: "Synthetic",
      last_name: "Student",
      deleted_at: null,
    }],
    parents_students: [{ student_id: "student", parent_id: "parent" }],
    contacts: [
      {
        id: "recipient-0",
        student_id: "student",
        parent_id: null,
        contact_type: "STUDENT",
        is_opted_out: false,
        phone_e164: "+15555550100",
        email: null,
      },
      {
        id: "recipient-1",
        student_id: null,
        parent_id: "parent",
        contact_type: "PARENT",
        is_opted_out: false,
        phone_e164: "+15555550101",
        email: null,
      },
    ],
    owned_numbers: [{
      id: "sender",
      phone_e164: "+15555550199",
      provider: "TWILIO",
      sender_type: "PHONE",
    }],
    automation_message_action_skips: [],
    automation_message_deliveries: [],
    messages: [],
    conversations: [],
    classes_students: [],
  };
  const rejectedPhones = new Set(
    db.contacts.slice(0, rejectedRecipients).map((row) => row.phone_e164),
  );
  const providerAttempts = [0, 0];
  const providerForms: URLSearchParams[] = [];
  const edgeStatuses: number[] = [];
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.hostname === "api.twilio.com") {
      const form = new URLSearchParams(await req.text());
      providerForms.push(form);
      const index = db.contacts.findIndex((row) =>
        row.phone_e164 === form.get("To")
      );
      if (index < 0) throw new Error("Unexpected synthetic destination");
      providerAttempts[index] = (providerAttempts[index] ?? 0) + 1;
      if (options.loseProviderResponse) {
        throw new TypeError("Synthetic lost provider response");
      }
      return rejectedPhones.has(form.get("To"))
        ? Response.json({
          code: providerCode,
          message: "The synthetic To number is not a valid phone number",
          status: 400,
        }, { status: 400 })
        : Response.json({ sid: "SMsynthetic", status: "queued" });
    }
    if (url.hostname !== "synthetic.invalid") {
      throw new Error("Unexpected network boundary");
    }
    if (url.pathname === "/functions/v1/send-message") {
      if (options.stripWorkerBearer) req.headers.delete("authorization");
      if (options.rejectWorkerKey) req.headers.set("apikey", "synthetic-anon-key");
      const response = await sendHandler!(req);
      edgeStatuses.push(response.status);
      return response;
    }
    const table = url.pathname.split("/").at(-1)!;
    if (table === "is_adminstaff_active") return Response.json(options.allowStaff ?? false);
    if (table === "claim_staff_sms_retry") {
      const args = await req.json() as { p_message_id: string };
      const message = db.messages.find((row) => row.id === args.p_message_id);
      if (message?.status !== "QUEUED") return Response.json(false);
      message.status = "SENDING";
      return Response.json(true);
    }
    if (table === "record_scheduled_sms_status") {
      const args = await req.json() as { p_message_id: string; p_sid: string; p_status: string };
      const message = db.messages.find((row) => row.id === args.p_message_id);
      if (!message || !message.scheduled_at || message.status !== "SENDING") return Response.json(false);
      message.message_sid = args.p_sid;
      message.status = args.p_status;
      return Response.json(true);
    }
    if (table === "claim_automation_message_send") {
      return Response.json({
        dispatch: true,
        recovery: options.recovery ?? false,
      });
    }
    if (table === "claim_automation_execution") {
      const args = await req.json() as { p_execution_id: string };
      const execution = db.automation_executions.find((row) =>
        row.id === args.p_execution_id
      )!;
      if (
        execution.status === "COMPLETED" || Number(execution.attempt_count) >= 8
      ) return Response.json([]);
      execution.attempt_count = Number(execution.attempt_count) + 1;
      execution.status = "PROCESSING";
      return Response.json([{ ...execution }]);
    }
    const allRows = db[table];
    if (!allRows) throw new Error(`Unmodelled database boundary ${table}`);
    const matches = (row: Row) =>
      [...url.searchParams].every(([column, expression]) => {
        if (["select", "order", "limit"].includes(column)) return true;
        if (expression.startsWith("eq.")) {
          return String(row[column]) === expression.slice(3);
        }
        if (expression === "is.null") return row[column] == null;
        if (expression.startsWith("lte.")) {
          return String(row[column]) <= expression.slice(4);
        }
        if (expression.startsWith("in.(")) {
          return expression.slice(4, -1).split(",").includes(
            String(row[column]),
          );
        }
        throw new Error(`Unmodelled filter ${column}`);
      });
    let rows = allRows.filter(matches);
    if (req.method === "POST") {
      const inserted = await req.json() as Row;
      if (
        table === "automation_message_deliveries" &&
        allRows.some((row) =>
          ["execution_id", "action_id", "contact_id", "student_id"].every(
            (column) => row[column] === inserted[column],
          )
        )
      ) {
        return Response.json({
          code: "23505",
          message: "Synthetic duplicate delivery",
        }, { status: 409 });
      }
      const row: Row = {
        ...(table === "automation_message_deliveries"
          ? {
            recipient_student_id: db.contacts.find((row) =>
              row.id === inserted.contact_id
            )?.student_id,
            recipient_parent_id: db.contacts.find((row) =>
              row.id === inserted.contact_id
            )?.parent_id,
          }
          : {}),
        id: `${table}-${allRows.length}`,
        ...(table === "automation_message_deliveries"
          ? { attempt_count: 1 }
          : {}),
        ...inserted,
      };
      allRows.push(row);
      rows = [row];
    } else if (req.method === "PATCH") {
      const patch = await req.json() as Row;
      rows = allRows.filter(matches);
      rows.forEach((row) => {
        Object.assign(row, patch);
        // External database boundary implements the separately tested status trigger.
        if (table === "messages" && patch.error_code === 21211) {
          for (
            const delivery of db.automation_message_deliveries.filter((d) =>
              d.message_id === row.id
            )
          ) {
            Object.assign(delivery, {
              terminal_failure: true,
              status: "FAILED",
            });
          }
        }
      });
    }
    if (
      req.headers.get("accept")?.includes("application/vnd.pgrst.object+json")
    ) {
      if (rows.length !== 1) {
        return Response.json({
          code: "PGRST116",
          message: "Synthetic singleton missing",
        }, { status: 406 });
      }
      return Response.json(rows[0]);
    }
    return Response.json(rows);
  };
  const client = createClient("http://synthetic.invalid", "synthetic-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { db, client, providerAttempts, providerForms, edgeStatuses };
}

Deno.test("linked staff SMS pins the sender, claims once, and keeps a lost acknowledgement unconfirmed", async () => {
  const f = fixture(0, 21211, { loseProviderResponse: true });
  f.db.owned_numbers[0].messaging_service_sid = "MGsynthetic";
  f.db.conversations.push({ id: "retry-conversation", owned_number_id: "sender", contact_id: "recipient-0", is_group_chat: false });
  f.db.messages.push({
    id: "linked-retry", conversation_id: "retry-conversation", direction: "OUTBOUND", body: "Retained synthetic body",
    to_number_e164: "+15555550100", staff_retry_provider: "TWILIO", staff_retry_sender_address: "+15555550199", status: "QUEUED",
  });
  const dispatch = () => f.client.functions.invoke("send-message", { body: { messageId: "linked-retry" } });
  await Promise.all([dispatch(), dispatch()]);
  assertEquals(f.providerAttempts, [1, 0]);
  assertEquals(f.providerForms[0].get("From"), "+15555550199");
  assertEquals(f.providerForms[0].get("MessagingServiceSid"), "MGsynthetic");
  assertEquals(f.providerForms[0].get("Body"), "Retained synthetic body");
  assertEquals(new URL(f.providerForms[0].get("StatusCallback")!).searchParams.get("staffRetryId"), "linked-retry");
  assertEquals(f.db.messages[0].status, "AMBIGUOUS");
  await dispatch();
  assertEquals(f.providerAttempts, [1, 0]);
});

Deno.test("a lost first staff SMS acknowledgement stays unconfirmed even without a stored staff actor", async () => {
  const f = fixture(0, 21211, { loseProviderResponse: true, allowStaff: true });
  f.db.conversations.push({ id: "staff-conversation", owned_number_id: "sender", contact_id: "recipient-0", is_group_chat: false });
  f.db.messages.push({
    id: "staff-first-send", conversation_id: "staff-conversation", direction: "OUTBOUND", body: "Synthetic first send",
    to_number_e164: "+15555550100", status: "QUEUED",
  });
  const response = await sendHandler!(new Request("http://synthetic.invalid/functions/v1/send-message", {
    method: "POST", headers: { Authorization: "Bearer synthetic-staff-token" },
    body: JSON.stringify({ messageId: "staff-first-send" }),
  }));
  await response.body?.cancel();
  assertEquals(f.providerAttempts, [1, 0]);
  assertEquals(f.db.messages[0].status, "AMBIGUOUS");
});

Deno.test("missing Twilio credentials fail before dispatch with a definitive result", async () => {
  const f = fixture(0, 21211, { allowStaff: true });
  f.db.conversations.push({ id: "staff-conversation", owned_number_id: "sender", contact_id: "recipient-0", is_group_chat: false });
  f.db.messages.push({
    id: "staff-config-rejection", conversation_id: "staff-conversation", direction: "OUTBOUND", body: "Synthetic configuration rejection",
    to_number_e164: "+15555550100", status: "QUEUED",
  });
  const previousAccount = Deno.env.get("TWILIO_ACCOUNT_SID");
  Deno.env.delete("TWILIO_ACCOUNT_SID");
  try {
    const response = await sendHandler!(new Request("http://synthetic.invalid/functions/v1/send-message", {
      method: "POST", headers: { Authorization: "Bearer synthetic-staff-token" },
      body: JSON.stringify({ messageId: "staff-config-rejection" }),
    }));
    await response.body?.cancel();
    assertEquals(f.providerAttempts, [0, 0]);
    assertEquals(f.db.messages[0].status, "FAILED");
  } finally {
    if (previousAccount) Deno.env.set("TWILIO_ACCOUNT_SID", previousAccount);
  }
});

Deno.test("Twilio rejection retains its structured provider code", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client } = fixture(1);
    try {
      await processExecution(client, "execution");
    } catch { /* rejected recipient */ }
    assertEquals(db.messages[0].error_code, 21211);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("unchanged 21211 destination stops retrying without repeating its accepted companion", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client, providerAttempts } = fixture(1);
    for (let i = 0; i < 8; i++) await processExecution(client, "execution");
    assertEquals(providerAttempts, [1, 1]);
    assertEquals(db.automation_message_deliveries[0].terminal_failure, true);
    assertEquals(db.messages[0].error_code, 21211);
    assertEquals(db.automation_executions[0].status, "COMPLETED");
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
Deno.test("automation sends when the gateway retains only the service API key", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client, providerAttempts } = fixture(0, 21211, { stripWorkerBearer: true });
    await processExecution(client, "execution");
    assertEquals(providerAttempts, [1, 1]);
    assertEquals(db.messages.map((row) => row.status), ["SENDING", "SENDING"]);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
Deno.test("rejected automation credentials exhaust retries without sending", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client, providerAttempts } = fixture(0, 21211, {
      stripWorkerBearer: true,
      rejectWorkerKey: true,
    });
    for (let i = 0; i < 8; i++) {
      try {
        await processExecution(client, "execution");
      } catch { /* rejected worker credential */ }
    }
    assertEquals(providerAttempts, [0, 0]);
    assertEquals(db.messages.length, 2);
    assertEquals(db.messages.map((row) => row.status), ["QUEUED", "QUEUED"]);
    assertEquals(db.automation_message_deliveries.map((row) => row.last_error), [
      "send-message returned HTTP 401",
      "send-message returned HTTP 401",
    ]);
    assertEquals(db.automation_message_deliveries.map((row) => row.attempt_count), [8, 8]);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("a retry after contact replacement cannot automatically replay terminal old content", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client, providerAttempts } = fixture(1);
    await processExecution(client, "execution");
    // A separate later action can retry this execution; model that durable claim boundary.
    db.automation_executions[0].status = "FAILED";
    const contact = db.contacts[0];
    db.contacts.push({
      ...contact,
      id: "corrected-contact",
      phone_e164: "+15555550200",
    });
    contact.student_id = null;
    contact.contact_type = "LEAD";
    await processExecution(client, "execution");
    assertEquals(providerAttempts, [1, 1]);
    assertEquals(db.messages.length, 2);
    assertEquals(db.messages[0].status, "FAILED");
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
Deno.test("other provider errors remain retryable", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { client, providerAttempts } = fixture(1, 21614);
    for (let i = 0; i < 2; i++) {
      try {
        await processExecution(client, "execution");
      } catch { /* retryable */ }
    }
    assertEquals(providerAttempts, [2, 1]);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("lost recovery provider response is unconfirmed rather than retryable failure", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client } = fixture(0, 21211, {
      recovery: true,
      loseProviderResponse: true,
    });
    try {
      await processExecution(client, "execution");
    } catch { /* unconfirmed sends */ }
    assertEquals(db.messages.map((row) => row.status), [
      "AMBIGUOUS",
      "AMBIGUOUS",
    ]);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("new automation can reach a corrected destination without recovering old content", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { db, client, providerAttempts } = fixture(1);
    await processExecution(client, "execution");
    db.contacts[0].phone_e164 = "+15555550200";
    db.automation_executions.push({
      ...db.automation_executions[0],
      id: "new-execution",
      status: "PENDING",
      attempt_count: 0,
    });
    await processExecution(client, "new-execution");
    assertEquals(providerAttempts, [2, 2]);
    assertEquals(db.messages.length, 4);
    assertEquals(db.messages[0].status, "FAILED");
    assertEquals(db.automation_executions[1].status, "COMPLETED");
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("scheduled text is held until due and repeated sends claim it once", async () => {
  const fetchBefore = globalThis.fetch;
  Deno.env.set("SCHEDULED_TEXT_DISPATCH_SECRET", "synthetic-scheduler-secret");
  try {
    const { db, providerAttempts } = fixture(0);
    db.conversations.push({
      id: "scheduled-conversation",
      contact_id: "recipient-0",
      owned_number_id: "sender",
      is_group_chat: false,
    });
    db.messages.push({
      id: "scheduled-message",
      conversation_id: "scheduled-conversation",
      body: "Scheduled text fixture",
      status: "SCHEDULED",
      scheduled_at: "2099-01-01T00:00:00.000Z",
      to_number_e164: "+15555550100",
    });

    const send = () => sendHandler!(new Request("http://synthetic.invalid/functions/v1/send-message", {
      method: "POST",
      headers: { "x-scheduled-text-dispatch": "synthetic-scheduler-secret" },
      body: JSON.stringify({ messageId: "scheduled-message" }),
    }));
    const scheduledAt = db.messages[0].scheduled_at;
    db.messages[0].scheduled_at = null;
    assertEquals((await send()).status, 403);
    db.messages[0].scheduled_at = scheduledAt;
    assertEquals((await send()).status, 200);
    assertEquals(providerAttempts, [0, 0]);
    assertEquals(db.messages[0].status, "SCHEDULED");

    db.messages[0].scheduled_at = "2020-01-01T00:00:00.000Z";
    const results = await Promise.all([send(), send()]);
    assertEquals(results.map((response) => response.status), [200, 200]);
    assertEquals(providerAttempts, [1, 0]);
    assertEquals(db.messages[0].status, "SENDING");
  } finally {
    Deno.env.delete("SCHEDULED_TEXT_DISPATCH_SECRET");
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("send-message denies missing and non-admin caller authorization", async () => {
  const fetchBefore = globalThis.fetch;
  try {
    const { providerAttempts } = fixture(0);
    for (const [authorization, status] of [[null, 401], ["Bearer synthetic-tutor", 403]] as const) {
      const response = await sendHandler!(new Request("http://synthetic.invalid/functions/v1/send-message", {
        method: "POST",
        headers: authorization ? { Authorization: authorization } : {},
        body: JSON.stringify({ messageId: "any-message" }),
      }));
      assertEquals(response.status, status);
    }
    assertEquals(providerAttempts, [0, 0]);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});

Deno.test("send-message accepts the scheduler secret and the runtime service API key", async () => {
  Deno.env.set("SCHEDULED_TEXT_DISPATCH_SECRET", "synthetic-scheduler-secret");
  try {
    for (
      const [headers, expected] of [
        [new Headers({ "x-scheduled-text-dispatch": "synthetic-scheduler-secret" }), 400],
        [new Headers({ apikey: "synthetic-key" }), 400],
        [new Headers({ apikey: "synthetic-anon-key" }), 401],
        [new Headers({ "x-scheduled-text-dispatch": "incorrect", apikey: "synthetic-key" }), 401],
      ] as const
    ) {
      const response = await sendHandler!(new Request("http://synthetic.invalid", {
        method: "POST",
        headers,
        body: "{}",
      }));
      assertEquals(response.status, expected);
    }
  } finally {
    Deno.env.delete("SCHEDULED_TEXT_DISPATCH_SECRET");
  }
});

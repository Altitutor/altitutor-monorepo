import { assertEquals } from "jsr:@std/assert";

type Handler = (request: Request) => Response | Promise<Response>;
let handler: Handler | undefined;
Object.defineProperty(Deno, "serve", { value: (callback: Handler) => { handler = callback; return {}; } });
const token = "synthetic-callback-secret";
const messageId = "fd587000-0000-4000-8000-0000000000aa";
const publicUrl = "https://fixture.invalid/functions/v1/twilio-status";
for (const [key, value] of Object.entries({
  SENTRY_DISABLED: "true", SENTRY_TEST_OPT_IN: "false", SENTRY_DSN: "",
  SUPABASE_URL: "https://synthetic.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-key",
  TWILIO_AUTH_TOKEN: token, TWILIO_VERIFY_SIGNATURE: "true", TWILIO_PUBLIC_URL_STATUS: publicUrl,
})) Deno.env.set(key, value);
await import("../index.ts");
if (!handler) throw new Error("Twilio status handler did not register");

async function sign(url: string, fields: Record<string, string>) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const payload = url + Object.keys(fields).sort().map((key) => key + fields[key]).join("");
  const signature = await crypto.subtle.sign("HMAC", key, bytes.encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

for (const [parameter, rpc] of [
  ["staffRetryId", "record_staff_sms_retry_status"],
  ["agentSmsId", "record_admin_agent_sms_status"],
  ["scheduledSmsId", "record_scheduled_sms_status"],
]) {
Deno.test(`a signed Twilio ${parameter} callback reconciles a send with no persisted provider SID`, async () => {
  const fields = { MessageSid: "SMsynthetic", MessageStatus: "sent", From: "+15555550101" };
  const callbackUrl = publicUrl + "?" + parameter + "=" + messageId;
  const originalFetch = globalThis.fetch;
  const writes: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    assertEquals(request.url, "https://synthetic.invalid/rest/v1/rpc/" + rpc);
    writes.push(await request.json());
    return Response.json(true);
  };
  const callback = (signature: string, url = callbackUrl) => handler!(new Request(url, {
    method: "POST", body: new URLSearchParams(fields), headers: { "X-Twilio-Signature": signature },
  }));
  try {
    const signature = await sign(callbackUrl, fields);
    const legitimate = await callback(signature);
    assertEquals(legitimate.status, 200);
    assertEquals(writes, [{ p_message_id: messageId, p_sid: "SMsynthetic", p_status: "SENT", p_from: "+15555550101" }]);
    const changed = await callback(signature, callbackUrl.replace("00aa", "00ab"));
    assertEquals(changed.status, 401);
    assertEquals(writes.length, 1);
    await legitimate.body?.cancel();
    await changed.body?.cancel();
  } finally {
    globalThis.fetch = originalFetch;
  }
});
}

Deno.test("unsigned ordinary scheduled callbacks settle only the known SID through the guarded transition", async () => {
  const originalFetch = globalThis.fetch;
  const paths: URLSearchParams[] = [];
  const writes: unknown[] = [];
  let failSettlement = false;
  Deno.env.set("TWILIO_VERIFY_SIGNATURE", "false");
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (request.method === "GET") {
      assertEquals(url.pathname, "/rest/v1/messages");
      paths.push(url.searchParams);
      return Response.json(url.searchParams.get("message_sid") === "eq.SMknown" ? [{ id: messageId }] : []);
    }
    assertEquals(url.pathname, "/rest/v1/rpc/record_scheduled_sms_status");
    writes.push(await request.json());
    return failSettlement ? Response.json({ message: "Synthetic settlement failure" }, { status: 500 }) : Response.json(true);
  };
  const callback = (sid: string, status: string) => handler!(new Request(publicUrl + "?scheduledSmsId=untrusted", {
    method: "POST", body: new URLSearchParams({ MessageSid: sid, MessageStatus: status }),
  }));
  try {
    for (const [sid, status] of [["SMknown", "delivered"], ["SMknown", "sent"], ["SMunknown", "delivered"]]) {
      const response = await callback(sid, status);
      assertEquals(response.status, 200);
      await response.body?.cancel();
    }
    assertEquals(paths[0].get("message_sid"), "eq.SMknown");
    assertEquals(paths[0].get("scheduled_at"), "not.is.null");
    assertEquals(paths[0].get("admin_agent_draft_recipient"), "is.null");
    assertEquals(paths[0].get("staff_retry_provider"), "is.null");
    assertEquals(paths[0].get("id"), null);
    assertEquals(writes, [
      { p_message_id: messageId, p_sid: "SMknown", p_status: "DELIVERED" },
      { p_message_id: messageId, p_sid: "SMknown", p_status: "SENT" },
    ]);
    failSettlement = true;
    const failed = await callback("SMknown", "delivered");
    assertEquals(failed.status, 500);
    await failed.body?.cancel();
  } finally {
    Deno.env.set("TWILIO_VERIFY_SIGNATURE", "true");
    globalThis.fetch = originalFetch;
  }
});

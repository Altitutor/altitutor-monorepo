import { assertEquals } from "jsr:@std/assert";

Deno.test("the existing scheduler sends an already-confirmed Agent SMS only once", async () => {
  const originalFetch = globalThis.fetch;
  const originalServe = Deno.serve;
  const fixtureEnv: Record<string, string> = {
    SUPABASE_URL: "https://fixture.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "fictional-service-key",
    SCHEDULED_TEXT_DISPATCH_SECRET: "fictional-scheduler",
    TWILIO_ACCOUNT_SID: "ACfictional",
    TWILIO_AUTH_TOKEN: "fictional-token",
    TWILIO_API_KEY_SID: "",
    TWILIO_API_KEY_SECRET: "",
    TWILIO_PUBLIC_URL_STATUS: "",
    TWILIO_PUBLIC_URL: "",
    SENTRY_DSN: "",
  };
  const previousEnv = Object.keys(fixtureEnv).map((name) =>
    [name, Deno.env.get(name)] as const
  );
  const phone = "+61491570006";
  let messageId = "message-1";
  let providerCalls = 0;
  let claims = 0;
  let provider = "TWILIO";
  let failedSends = 0;
  let scheduledAppleId = false;
  let lookupFails = false;
  let terminalWrites = 0;
  let ordinary = false;
  let blocked = false;
  let ordinaryFailures = 0;
  let loseProviderResponse = false;
  let confirmedCallbackUrl: string | null = null;
  let scheduledTwilio = false;
  let providerHttpStatus: number | undefined;
  let assignmentClears = 0;
  let persistedDeliveryState: string | undefined;
  let bridgeCommands = 0;
  let handler: ((request: Request) => Response | Promise<Response>) | undefined;

  try {
    for (const [name, value] of Object.entries(fixtureEnv)) {
      Deno.env.set(name, value);
    }
    Reflect.set(Deno, "serve", (callback: typeof handler) => {
      handler = callback;
    });
    globalThis.fetch = async (input, options) => {
      const request = new Request(input, options);
      const url = new URL(request.url);
      if (url.hostname === "api.twilio.com") {
        providerCalls++;
        const form = new URLSearchParams(await request.text());
        assertEquals(form.get("MessagingServiceSid"), "MGfictional");
        assertEquals(form.get("From"), ordinary ? null : "+61491570007");
        confirmedCallbackUrl = form.get("StatusCallback");
        assertEquals(new URL(confirmedCallbackUrl!).searchParams.get(ordinary ? "scheduledSmsId" : "agentSmsId"), messageId);
        if (providerHttpStatus) {
          return Response.json({ message: "Fictional uncertain response" }, { status: providerHttpStatus });
        }
        if (loseProviderResponse) throw new TypeError("Fictional acknowledgement lost after provider acceptance");
        return Promise.resolve(
          Response.json({ sid: "SMfictional", from: "+61491570007" }),
        );
      }
      if (url.hostname !== "fixture.example.test") {
        throw new Error("Unexpected fixture request");
      }
      if (request.method === "PATCH") {
        const patch = await request.json();
        if (url.pathname === "/rest/v1/conversations") assignmentClears++;
        if ((scheduledAppleId || scheduledTwilio) && patch.status === "SENDING") {
          return Response.json([{ id: messageId }]);
        }
        if (patch.status === "AMBIGUOUS") {
          assertEquals(url.searchParams.get("status"), "in.(SENDING)");
          assertEquals(url.searchParams.get("message_sid"), "is.null");
          persistedDeliveryState = patch.status;
        }
        if (patch.status === "FAILED") {
          if (url.searchParams.get("admin_agent_draft_recipient") === "is.null") {
            assertEquals(url.searchParams.get("status"), "in.(QUEUED)");
            assertEquals(url.searchParams.get("message_sid"), "is.null");
            if (ordinary) ordinaryFailures++;
            return new Response(null, { status: 204 });
          }
          terminalWrites++;
          assertEquals(url.searchParams.get("status"), "eq.QUEUED");
          failedSends++;
        }
        return new Response(null, { status: 204 });
      }
      switch (url.pathname) {
        case "/rest/v1/messages":
          if (lookupFails) return Response.json({ message: "Synthetic read outage" }, { status: 503 });
          return Promise.resolve(Response.json([{
            id: messageId,
            body: "Fictional approved text",
            conversation_id: "conversation-1",
            scheduled_at: scheduledAppleId || scheduledTwilio ? "2025-01-01T00:00:00Z" : null,
            to_number_e164: scheduledAppleId
              ? "fictional.apple@example.test"
              : phone,
            created_by_staff_id: "staff-1",
            admin_agent_draft_recipient: ordinary ? null : {
              contactId: "contact-1",
              studentId: "student-1",
              senderId: "sender-1",
              senderRoute: {
                provider: scheduledAppleId ? "IMESSAGE" : "TWILIO",
                address: "+61491570007",
              },
            },
          }]));
        case "/rest/v1/conversations":
          return Promise.resolve(Response.json([{
            id: "conversation-1",
            contact_id: "contact-1",
            owned_number_id: "sender-1",
            is_group_chat: false,
          }]));
        case "/rest/v1/owned_numbers":
          return Promise.resolve(Response.json([{
            id: "sender-1",
            provider,
            messaging_service_sid: "MGfictional",
            sender_type: "PHONE",
            phone_e164: "+61491570007",
          }]));
        case "/rest/v1/contacts":
          return Promise.resolve(
            Response.json([{
              phone_e164: phone,
              email: "  Fictional.Apple@Example.Test  ",
              is_opted_out: false,
            }]),
          );
        case "/rest/v1/rpc/record_admin_agent_sms_status":
        case "/rest/v1/rpc/record_scheduled_sms_status": {
          assertEquals(url.pathname.endsWith(ordinary ? "record_scheduled_sms_status" : "record_admin_agent_sms_status"), true);
          const recorded = await request.json();
          assertEquals(recorded, {
            p_message_id: messageId, p_sid: loseProviderResponse ? "SMaccepted" : "SMfictional",
            p_status: loseProviderResponse ? "DELIVERED" : "SENDING",
            p_from: "+61491570007", p_messaging_service_sid: "MGfictional",
          });
          if (!ordinary && recorded.p_status === "SENDING") assignmentClears++;
          persistedDeliveryState = recorded.p_status;
          return Response.json(true);
        }
        case "/rest/v1/rpc/ensure_imessage_send_command":
          bridgeCommands++;
          return Response.json({ id: "fictional-connector-command" });
        case "/rest/v1/rpc/claim_automation_message_send":
          claims++;
          return Promise.resolve(Response.json(blocked ? { dispatch: false, blocked: true } : { dispatch: claims === 1 || loseProviderResponse || scheduledTwilio }));
        default:
          throw new Error("Unexpected fixture route " + url.pathname);
      }
    };
    await import("../index.ts");
    if (!handler) throw new Error("The Edge handler did not initialize");
    const dispatch = () =>
      handler!(
        new Request("https://fixture.example.test/functions/v1/send-message", {
          method: "POST",
          headers: {
            "x-scheduled-text-dispatch": "fictional-scheduler",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ messageId }),
        }),
      );
    const immediate = () =>
      handler!(
        new Request("https://fixture.example.test/functions/v1/send-message", {
          method: "POST",
          headers: { Authorization: "Bearer fictional-service-key", "Content-Type": "application/json" },
          body: JSON.stringify({ messageId }),
        }),
      );
    lookupFails = true;
    assertEquals((await immediate()).status, 500);
    assertEquals(terminalWrites, 0);
    lookupFails = false;
    assertEquals((await dispatch()).status, 200);
    assertEquals(assignmentClears, 1);
    assertEquals((await dispatch()).status, 200);
    assertEquals(assignmentClears, 1);
    lookupFails = true;
    assertEquals((await immediate()).status, 500);
    assertEquals(terminalWrites, 0);
    lookupFails = false;
    assertEquals(claims, 2);
    assertEquals(providerCalls, 1);
    provider = "IMESSAGE";
    assertEquals((await dispatch()).status, 409);
    assertEquals(failedSends, 1);
    assertEquals(providerCalls, 1);
    scheduledAppleId = true;
    assertEquals((await dispatch()).status, 200);
    assertEquals(bridgeCommands, 1);
    assertEquals(providerCalls, 1);

    ordinary = true;
    scheduledAppleId = false;
    provider = "TWILIO";
    lookupFails = true;
    assertEquals((await immediate()).status, 500);
    assertEquals(ordinaryFailures, 1);
    lookupFails = false;
    blocked = true;
    assertEquals((await immediate()).status, 500);
    assertEquals(ordinaryFailures, 2);
    assertEquals(providerCalls, 1);

    // The callback comes through the real Edge handler after the browser/SMS
    // dispatcher only received an ambiguous transport failure.
    ordinary = false;
    blocked = false;
    loseProviderResponse = true;
    messageId = "message-2";
    assertEquals((await dispatch()).status, 500);
    assertEquals(persistedDeliveryState, "AMBIGUOUS");
    assertEquals(providerCalls, 2);
    for (const status of [408, 503]) {
      scheduledTwilio = true;
      providerHttpStatus = status;
      loseProviderResponse = false;
      messageId = "scheduled-" + status;
      persistedDeliveryState = undefined;
      assertEquals((await dispatch()).status, 500);
      assertEquals(persistedDeliveryState, "AMBIGUOUS");
    }
    const agentCallback = { url: confirmedCallbackUrl!, id: messageId };
    ordinary = true;
    providerHttpStatus = 503;
    messageId = "ordinary-scheduled";
    persistedDeliveryState = undefined;
    assertEquals((await dispatch()).status, 500);
    assertEquals(persistedDeliveryState, "AMBIGUOUS");
    const ordinaryCallback = { url: confirmedCallbackUrl!, id: messageId };
    loseProviderResponse = true;
    const expectedProviderCalls = providerCalls;
    await import("../../twilio-status/index.ts");
    for (const target of [agentCallback, ordinaryCallback]) {
      ordinary = target === ordinaryCallback;
      messageId = target.id;
      await confirmDelivery(target.url);
    }
    async function confirmDelivery(callbackUrl: string) {
      const fields = { From: "+61491570007", MessageSid: "SMaccepted", MessageStatus: "delivered", MessagingServiceSid: "MGfictional" };
      const canonical = callbackUrl + Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => key + value).join("");
      const encoder = new TextEncoder();
      const key = await crypto.subtle.importKey("raw", encoder.encode(fixtureEnv.TWILIO_AUTH_TOKEN),
        { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
      const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(canonical));
      const callback = await handler!(new Request(callbackUrl, {
        method: "POST",
        headers: { "X-Twilio-Signature": btoa(String.fromCharCode(...new Uint8Array(signed))) },
        body: new URLSearchParams(fields),
      }));
      assertEquals(callback.status, 200);
      await callback.body?.cancel();
      assertEquals(persistedDeliveryState, "DELIVERED");
      assertEquals(providerCalls, expectedProviderCalls);
    }
  } finally {
    globalThis.fetch = originalFetch;
    Reflect.set(Deno, "serve", originalServe);
    for (const [name, value] of previousEnv) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

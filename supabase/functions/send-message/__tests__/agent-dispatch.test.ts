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
    SENTRY_DSN: "",
  };
  const previousEnv = Object.keys(fixtureEnv).map((name) =>
    [name, Deno.env.get(name)] as const
  );
  const phone = "+61491570006";
  let providerCalls = 0;
  let claims = 0;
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
        assertEquals(form.get("From"), "+61491570007");
        return Promise.resolve(
          Response.json({ sid: "SMfictional", from: "+61491570007" }),
        );
      }
      if (url.hostname !== "fixture.example.test") {
        throw new Error("Unexpected fixture request");
      }
      if (request.method === "PATCH") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      switch (url.pathname) {
        case "/rest/v1/messages":
          return Promise.resolve(Response.json([{
            id: "message-1",
            body: "Fictional approved text",
            conversation_id: "conversation-1",
            scheduled_at: null,
            to_number_e164: phone,
            created_by_staff_id: "staff-1",
            admin_agent_draft_recipient: {
              contactId: "contact-1",
              studentId: "student-1",
              senderId: "sender-1",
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
            provider: "TWILIO",
            messaging_service_sid: "MGfictional",
            sender_type: "PHONE",
            phone_e164: "+61491570007",
          }]));
        case "/rest/v1/contacts":
          return Promise.resolve(
            Response.json([{ phone_e164: phone, is_opted_out: false }]),
          );
        case "/rest/v1/rpc/claim_automation_message_send":
          claims++;
          return Promise.resolve(Response.json({ dispatch: claims === 1 }));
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
          body: JSON.stringify({ messageId: "message-1" }),
        }),
      );
    assertEquals((await dispatch()).status, 200);
    assertEquals((await dispatch()).status, 200);
    assertEquals(claims, 2);
    assertEquals(providerCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Reflect.set(Deno, "serve", originalServe);
    for (const [name, value] of previousEnv) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

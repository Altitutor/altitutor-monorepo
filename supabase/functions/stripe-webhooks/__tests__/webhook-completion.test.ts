import { assertEquals, assertNotEquals } from "jsr:@std/assert";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { markStripeWebhookProcessed } from "../shared/webhook-completion.ts";

type ReceiptWrite = {
  query: URLSearchParams;
  body: {
    processed: boolean;
    processed_at: string;
    business_completed_at?: string | null;
  };
};

function mockReceiptWrites(responses: Array<() => Response>) {
  const writes: ReceiptWrite[] = [];
  const supabase = createClient("https://supabase.test", "fixture-key", {
    auth: { persistSession: false },
    global: {
      fetch: (url, init) => {
        writes.push({
          query: new URL(String(url)).searchParams,
          body: JSON.parse(String(init?.body)),
        });
        const respond = responses.shift();
        if (!respond) throw new Error("Unexpected receipt write");
        return Promise.resolve(respond());
      },
    },
  });
  return { supabase, writes };
}

const updated = () => new Response(null, { status: 204 });
const exactCount = (count: number) =>
  new Response(null, {
    status: 204,
    headers: { "content-range": `*/${count}` },
  });

Deno.test("Stripe receipt stores business completion with clean fresh acknowledgement", async () => {
  const { supabase, writes } = mockReceiptWrites([() => exactCount(1)]);

  await markStripeWebhookProcessed(supabase, "evt_fresh", {
    insertedReceipt: true,
    businessCompleted: true,
  });

  assertEquals(writes.length, 1);
  const [write] = writes;
  assertEquals(write.query.get("stripe_event_id"), "eq.evt_fresh");
  assertEquals(write.query.get("processed"), "eq.false");
  assertEquals(write.query.get("error_message"), "is.null");
  assertEquals(write.body.processed, true);
  assertEquals(write.body.business_completed_at, write.body.processed_at);
});

Deno.test("uncertain business handling acknowledges a fresh Stripe receipt without proof", async () => {
  const { supabase, writes } = mockReceiptWrites([updated]);

  await markStripeWebhookProcessed(supabase, "evt_uncertain", {
    insertedReceipt: true,
    businessCompleted: false,
  });

  assertEquals(writes.length, 1);
  assertEquals(writes[0].body.processed, true);
  assertEquals(writes[0].body.business_completed_at, undefined);
});

Deno.test("a retry or overlapping attempt preserves acknowledgement and clears stale proof", async () => {
  const { supabase, writes } = mockReceiptWrites([updated]);

  await markStripeWebhookProcessed(supabase, "evt_preexisting", {
    insertedReceipt: false,
    businessCompleted: true,
  });

  assertEquals(writes.length, 1);
  assertEquals(writes[0].query.get("error_message"), null);
  assertEquals(writes[0].body.processed, true);
  assertEquals(writes[0].body.business_completed_at, null);
});

Deno.test("a concurrent acknowledgement or recorded failure blocks a fresh completion witness", async () => {
  const { supabase, writes } = mockReceiptWrites([
    () => exactCount(0),
    updated,
  ]);

  await markStripeWebhookProcessed(supabase, "evt_conflict", {
    insertedReceipt: true,
    businessCompleted: true,
  });

  assertEquals(writes.length, 2);
  assertEquals(writes[0].query.get("error_message"), "is.null");
  assertEquals(writes[1].query.get("error_message"), null);
  assertEquals(writes[1].body.processed, true);
  assertEquals(writes[1].body.business_completed_at, null);
});

Deno.test("a returned proof-write error falls back to legacy Stripe acknowledgement", async () => {
  const proofColumnUnavailable = () =>
    Response.json(
      { code: "PGRST204", message: "fixture proof column unavailable" },
      { status: 400 },
    );
  const { supabase, writes } = mockReceiptWrites([
    proofColumnUnavailable,
    updated,
  ]);

  await markStripeWebhookProcessed(supabase, "evt_legacy_schema", {
    insertedReceipt: true,
    businessCompleted: true,
  });

  assertEquals(writes.length, 2);
  assertEquals(writes[1].body.processed, true);
  assertEquals(writes[1].body.business_completed_at, undefined);
});

Deno.test("a same-millisecond fallback acknowledgement cannot match completion proof", async () => {
  const { supabase, writes } = mockReceiptWrites([
    () => exactCount(0),
    () => Response.json({ code: "PGRST204" }, { status: 400 }),
    updated,
  ]);

  await markStripeWebhookProcessed(supabase, "evt_conflict_fallback", {
    insertedReceipt: true,
    businessCompleted: true,
  });

  assertEquals(writes.length, 3);
  const [proof, clear, fallback] = writes.map((write) => write.body);
  assertEquals(clear.business_completed_at, null);
  assertEquals(fallback.business_completed_at, undefined);
  // All writes in this attempt use a single clock reading.
  assertEquals(
    new Date(proof.processed_at).toISOString(),
    fallback.processed_at,
  );
  assertEquals(proof.business_completed_at, proof.processed_at);
  assertNotEquals(proof.business_completed_at, fallback.processed_at);
});

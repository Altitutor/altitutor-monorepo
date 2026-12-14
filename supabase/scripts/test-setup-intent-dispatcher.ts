// Run explicitly with --no-check because the full dispatcher has unrelated baseline type errors:
// deno test --no-check --config supabase/functions/deno.json --frozen-lockfile --allow-env supabase/scripts/test-setup-intent-dispatcher.ts
import { expect } from "jsr:@std/expect";
import Stripe from "npm:stripe@16.6.0";
import {
  customerId,
  dbUrl,
  eventId,
  type Handler,
  paymentMethodId,
  PaymentSetupFixture,
  serviceRoleKey,
  stripeKey,
  studentId,
} from "../functions/_shared/__tests__/setup-intent-fixture.ts";

const signingSecret = "whsec_synthetic";

async function deliver(dispatch: Handler, methodId: string | null) {
  const body = JSON.stringify({
    id: eventId,
    type: "setup_intent.succeeded",
    data: {
      object: {
        customer: customerId,
        payment_method: methodId,
        metadata: { student_id: studentId },
      },
    },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await Stripe.createSubtleCryptoProvider()
    .computeHMACSignatureAsync(`${timestamp}.${body}`, signingSecret);
  return dispatch(
    new Request("https://edge.fixture.invalid/stripe-webhooks", {
      method: "POST",
      headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
      body,
    }),
  );
}

Deno.test("signed SetupIntent delivery uses durable receipts before deduplication", async (t) => {
  const originalServe = Deno.serve;
  const originalEnvGet = Deno.env.get;
  const originalFetch = globalThis.fetch;
  const environment: Record<string, string> = {
    SUPABASE_URL: dbUrl,
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
    STRIPE_SECRET_KEY: stripeKey,
    STRIPE_WEBHOOK_SECRET: signingSecret,
  };
  const handlers: Handler[] = [];
  Deno.env.get = (name) => environment[name];
  Deno.serve =
    ((handler: Handler) =>
      handlers.push(handler)) as unknown as typeof Deno.serve;

  try {
    await import("../functions/stripe-webhooks/index.ts");
    expect(handlers).toHaveLength(1);
    const [dispatch] = handlers;

    await t.step(
      "a terminal skip retries receipt failures and deduplicates after completion",
      async () => {
        const fixture = new PaymentSetupFixture();
        globalThis.fetch = fixture.fetch;
        fixture.receiptInsertFails = true;

        expect((await deliver(dispatch, null)).status).toBe(500);
        expect(fixture.receipts.size).toBe(0);

        fixture.receiptInsertFails = false;
        fixture.receiptUpdateFails = true;
        expect((await deliver(dispatch, null)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_receipt_update_failed",
        });

        fixture.receiptUpdateFails = false;
        expect((await deliver(dispatch, null)).status).toBe(200);
        expect(fixture.receipts.get(eventId)).toMatchObject({
          processed: true,
          error_message: "Missing payment_method or customer",
        });
        const duplicate = await deliver(dispatch, null);
        expect(duplicate.status).toBe(200);
        expect(await duplicate.json()).toEqual({
          received: true,
          already_processed: true,
        });
        expect(fixture.insertAttempts).toBe(0);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "redelivery completes a receipt after the card has already persisted",
      async () => {
        const fixture = new PaymentSetupFixture();
        globalThis.fetch = fixture.fetch;
        fixture.receiptUpdateFails = true;

        expect((await deliver(dispatch, paymentMethodId)).status).toBe(500);
        expect(fixture.methods.get(paymentMethodId)?.student_id).toBe(
          studentId,
        );
        expect(fixture.receipts.get(eventId)?.processed).toBe(false);

        fixture.receiptUpdateFails = false;
        expect((await deliver(dispatch, paymentMethodId)).status).toBe(200);
        expect(fixture.receipts.get(eventId)).toMatchObject({
          processed: true,
          error_message: null,
        });
        expect(fixture.insertAttempts).toBe(1);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );
  } finally {
    Deno.serve = originalServe;
    Deno.env.get = originalEnvGet;
    globalThis.fetch = originalFetch;
  }
});

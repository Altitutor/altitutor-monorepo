import { expect } from "jsr:@std/expect";
import { createClient } from "jsr:@supabase/supabase-js@2";
import Stripe from "npm:stripe@16.6.0";
import { handleSetupIntentSucceeded } from "../../stripe-webhooks/shared/setup-intent-succeeded.ts";

const studentId = "11111111-1111-4111-8111-111111111111";
const otherStudentId = "22222222-2222-4222-8222-222222222222";
const customerId = "cus_synthetic";
const setupIntentId = "seti_synthetic";
const paymentMethodId = "pm_synthetic";
const eventId = "evt_synthetic";
const dbUrl = "https://db.fixture.invalid";
const stripeKey = "sk_test_synthetic";

type Handler = (request: Request) => Response | Promise<Response>;
type Method = {
  student_id: string;
  stripe_payment_method_id: string;
  is_default: boolean;
};
type Receipt = { processed: boolean; error_message?: string | null };

function paymentMethod(
  student_id: string,
  stripe_payment_method_id = paymentMethodId,
): Method {
  return { student_id, stripe_payment_method_id, is_default: true };
}

class PaymentSetupFixture {
  readonly methods = new Map<string, Method>();
  readonly receipts = new Map<string, Receipt>();
  studentMetadata = studentId;
  stripeCustomer = customerId;
  resolvedStudentId: string | null = studentId;
  billingCustomer: string | null = customerId;
  billingLookupFails = false;
  historicalOwner: string | null = null;
  attachedCustomer: string | { id: string } | null | undefined = customerId;
  paymentMethodReads = 0;
  insertFailure: string | null = null;
  ownerLookupFails = false;
  receiptUpdateFails = false;
  insertAttempts = 0;
  conflicts = 0;
  beforeStudentMethodsRead: (() => Promise<void>) | undefined;
  unexpectedRequests: string[] = [];

  fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const { pathname, searchParams } = url;
    const { method } = request;
    const json = (data: unknown) => Response.json(data);
    const failure = (code: string, status: number) =>
      Response.json({ code, message: "Synthetic database error" }, { status });

    if (url.origin === "https://api.stripe.com" && method === "GET") {
      if (pathname === `/v1/setup_intents/${setupIntentId}`) {
        return json({
          id: setupIntentId,
          status: "succeeded",
          customer: this.stripeCustomer,
          payment_method: paymentMethodId,
          metadata: { student_id: this.studentMetadata },
        });
      }
      if (pathname === `/v1/payment_methods/${paymentMethodId}`) {
        this.paymentMethodReads++;
        return json({
          id: paymentMethodId,
          customer: this.attachedCustomer,
          card: { brand: "visa", last4: "4242" },
        });
      }
    }

    if (url.origin === dbUrl) {
      if (pathname === "/rest/v1/rpc/service_is_public_link_revoked") {
        return json(false);
      }
      if (pathname === "/rest/v1/rpc/resolve_merged_student_id") {
        return json(this.resolvedStudentId);
      }
      if (pathname === "/rest/v1/students") {
        return json([{ id: studentId, status: "TRIAL" }]);
      }
      if (
        pathname === "/rest/v1/students_billing" &&
        searchParams.get("student_id") === `eq.${studentId}`
      ) {
        if (this.billingLookupFails) return failure("08006", 503);
        return json(
          this.billingCustomer
            ? [{ stripe_customer_id: this.billingCustomer }]
            : [],
        );
      }
      if (
        pathname === "/rest/v1/student_billing_customer_history" &&
        searchParams.get("stripe_customer_id") === `eq.${customerId}`
      ) {
        return json(
          this.historicalOwner ? [{ student_id: this.historicalOwner }] : [],
        );
      }
      if (pathname === "/rest/v1/student_subscriptions") return json([]);

      if (pathname === "/rest/v1/student_payment_methods" && method === "GET") {
        const owner = searchParams.get("student_id");
        const stripeMethod = searchParams.get("stripe_payment_method_id");
        if (stripeMethod && this.ownerLookupFails) return failure("08006", 503);
        const rows = [...this.methods.values()].filter((row) =>
          (!owner || owner === `eq.${row.student_id}`) &&
          (!stripeMethod ||
            stripeMethod === `eq.${row.stripe_payment_method_id}`)
        );
        if (owner && !stripeMethod) await this.beforeStudentMethodsRead?.();
        return json(rows);
      }

      if (
        pathname === "/rest/v1/student_payment_methods" && method === "POST"
      ) {
        this.insertAttempts++;
        const row: Method = await request.json();
        if (this.insertFailure) return failure(this.insertFailure, 409);
        if (this.methods.has(row.stripe_payment_method_id)) {
          this.conflicts++;
          return failure("23505", 409);
        }
        this.methods.set(row.stripe_payment_method_id, row);
        return new Response(null, { status: 201 });
      }

      if (
        pathname === "/rest/v1/stripe_webhook_events" &&
        searchParams.get("stripe_event_id") === `eq.${eventId}`
      ) {
        if (method === "PATCH") {
          const update: Partial<Receipt> = await request.json();
          if (update.processed && this.receiptUpdateFails) {
            return failure("08006", 503);
          }
          const receipt = this.receipts.get(eventId);
          const matches = !!receipt &&
            !(searchParams.get("processed") === "eq.false" &&
              receipt.processed);
          if (matches) Object.assign(receipt, update);
          return new Response(null, {
            status: 204,
            headers: { "content-range": `*/${matches ? 1 : 0}` },
          });
        }
      }
    }

    this.unexpectedRequests.push(`${method} ${url.origin}${pathname}`);
    return new Response(null, { status: 500 });
  };
}

function verify(handler: Handler, id: string | null = setupIntentId) {
  return handler(
    new Request("https://edge.fixture.invalid/payment-methods", {
      method: "POST",
      body: JSON.stringify({
        action: "verify_payment_method",
        registrationToken: "test-registration-token",
        setupIntentId: id,
      }),
    }),
  );
}

type SetupIntent = Parameters<
  typeof handleSetupIntentSucceeded
>[0]["setupIntent"];

function deliverWebhook(
  fixture: PaymentSetupFixture,
  setupIntent: Partial<SetupIntent> = {},
  { recordReceipt = true } = {},
) {
  if (recordReceipt && !fixture.receipts.has(eventId)) {
    fixture.receipts.set(eventId, { processed: false, error_message: null });
  }
  const stripe = new Stripe(stripeKey, {
    apiVersion: "2024-06-20",
    httpClient: Stripe.createFetchHttpClient(fixture.fetch),
  });
  const supabase = createClient(dbUrl, "synthetic-service-key", {
    auth: { persistSession: false },
    global: { fetch: fixture.fetch },
  });
  return handleSetupIntentSucceeded({
    stripe,
    supabase,
    eventId,
    setupIntent: {
      payment_method: paymentMethodId,
      customer: customerId,
      metadata: { student_id: studentId },
      ...setupIntent,
    },
    captureException: () => {},
  });
}

Deno.test("SetupIntent verification and Stripe delivery share owner-checked persistence", async (t) => {
  const originalServe = Deno.serve;
  const originalEnvGet = Deno.env.get;
  const originalFetch = globalThis.fetch;
  const environment: Record<string, string> = {
    SUPABASE_URL: dbUrl,
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-key",
    STRIPE_SECRET_KEY: stripeKey,
  };
  const handlers: Handler[] = [];
  Deno.env.get = (name) => environment[name];
  Deno.serve =
    ((handler: Handler) =>
      handlers.push(handler)) as unknown as typeof Deno.serve;

  try {
    await import("../../payment-methods/index.ts");
    expect(handlers).toHaveLength(1);
    const [verifier] = handlers;

    await t.step(
      "a nonhistorical event customer must match current billing for the resolved student",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.billingCustomer = "cus_different";

        const response = await deliverWebhook(fixture);
        expect(response.status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_customer_mismatch",
        });
        expect(fixture.paymentMethodReads).toBe(0);
        expect(fixture.insertAttempts).toBe(0);

        fixture.historicalOwner = otherStudentId;
        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)?.processed).toBe(false);
        expect(fixture.insertAttempts).toBe(0);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "missing or unreadable current billing keeps the webhook retryable",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.billingCustomer = null;
        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_billing_not_initialized",
        });

        fixture.billingLookupFails = true;
        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_billing_lookup_failed",
        });
        expect(fixture.paymentMethodReads).toBe(0);
        expect(fixture.insertAttempts).toBe(0);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "a delayed event cannot save a detached or differently attached method",
      async () => {
        for (const attachment of [null, "cus_different"]) {
          const fixture = new PaymentSetupFixture();
          fixture.attachedCustomer = attachment;
          const response = await deliverWebhook(fixture);
          expect(response.status).toBe(200);
          expect(fixture.receipts.get(eventId)).toMatchObject({
            processed: true,
            error_message:
              "Payment method is no longer attached to the SetupIntent customer",
          });
          expect(fixture.paymentMethodReads).toBe(1);
          expect(fixture.insertAttempts).toBe(0);
          expect(fixture.unexpectedRequests).toEqual([]);
        }

        const fixture = new PaymentSetupFixture();
        fixture.attachedCustomer = undefined;
        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_attachment_unconfirmed",
        });
        expect(fixture.insertAttempts).toBe(0);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "a historical customer is skipped only after its receipt is durably completed",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.billingCustomer = "cus_retained";
        fixture.historicalOwner = studentId;
        fixture.receiptUpdateFails = true;
        const setupIntent = { metadata: { student_id: otherStudentId } };

        expect((await deliverWebhook(fixture, setupIntent)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_receipt_update_failed",
        });

        fixture.receiptUpdateFails = false;
        expect((await deliverWebhook(fixture, setupIntent)).status).toBe(200);
        expect(fixture.receipts.get(eventId)).toMatchObject({
          processed: true,
          error_message: "Saved card belongs to a historical merged customer",
        });
        expect(fixture.paymentMethodReads).toBe(0);
        expect(fixture.insertAttempts).toBe(0);
        expect(fixture.unexpectedRequests).toEqual([]);

        const activeCustomer = new PaymentSetupFixture();
        activeCustomer.historicalOwner = studentId;
        activeCustomer.attachedCustomer = { id: customerId };
        expect((await deliverWebhook(activeCustomer, setupIntent)).status).toBe(
          200,
        );
        expect(activeCustomer.methods.get(paymentMethodId)?.student_id).toBe(
          studentId,
        );
        expect(activeCustomer.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "missing event fields or student cannot acknowledge a missing receipt",
      async () => {
        for (
          const setupIntent of [{ payment_method: null }, { metadata: {} }]
        ) {
          const fixture = new PaymentSetupFixture();
          const response = await deliverWebhook(fixture, setupIntent, {
            recordReceipt: false,
          });
          expect(response.status).toBe(500);
          expect(fixture.receipts.has(eventId)).toBe(false);
          expect(fixture.insertAttempts).toBe(0);
          expect(fixture.unexpectedRequests).toEqual([]);
        }
      },
    );

    await t.step(
      "a different persisted owner cannot verify or complete the receipt",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.methods.set(paymentMethodId, paymentMethod(otherStudentId));
        fixture.methods.set("pm_older", paymentMethod(studentId, "pm_older"));
        globalThis.fetch = fixture.fetch;

        const result = await verify(verifier);
        expect(result.status).toBe(200);
        expect(await result.json()).toEqual({
          verified: false,
          code: "payment_method_owner_mismatch",
        });

        const delivery = await deliverWebhook(fixture);
        expect(delivery.status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "payment_method_owner_mismatch",
        });
        expect(fixture.methods.get(paymentMethodId)?.student_id).toBe(
          otherStudentId,
        );
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "concurrent writers reconcile to one owned row and acknowledge delivery",
      async () => {
        const fixture = new PaymentSetupFixture();
        globalThis.fetch = fixture.fetch;
        const bothRead = Promise.withResolvers<void>();
        let reads = 0;
        fixture.beforeStudentMethodsRead = () => {
          if (++reads === 2) bothRead.resolve();
          return bothRead.promise;
        };

        const [verification, delivery] = await Promise.all([
          verify(verifier),
          deliverWebhook(fixture),
        ]);
        expect(await verification.json()).toMatchObject({ verified: true });
        expect(delivery.status).toBe(200);
        expect(await delivery.json()).toEqual({ received: true });
        expect(fixture.receipts.get(eventId)).toMatchObject({
          processed: true,
          error_message: null,
        });
        expect(fixture.methods.size).toBe(1);
        expect(fixture.methods.get(paymentMethodId)).toMatchObject(
          paymentMethod(studentId),
        );
        expect(fixture.insertAttempts).toBe(2);
        expect(fixture.conflicts).toBe(1);

        expect(await (await verify(verifier)).json()).toMatchObject({
          verified: true,
        });
        expect(fixture.insertAttempts).toBe(2);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "SetupIntent metadata and Stripe customer are checked before persistence",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.methods.set(paymentMethodId, paymentMethod(studentId));
        globalThis.fetch = fixture.fetch;

        fixture.studentMetadata = otherStudentId;
        expect(await (await verify(verifier)).json()).toEqual({
          verified: false,
          code: "student_mismatch",
        });
        fixture.studentMetadata = studentId;
        fixture.stripeCustomer = "cus_other";
        expect(await (await verify(verifier)).json()).toEqual({
          verified: false,
          code: "customer_mismatch",
        });
        expect(fixture.insertAttempts).toBe(0);
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "unconfirmed writes stay retryable even when an older method exists",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.methods.set("pm_older", paymentMethod(studentId, "pm_older"));
        fixture.insertFailure = "23505";
        globalThis.fetch = fixture.fetch;

        expect(await (await verify(verifier)).json()).toEqual({
          verified: false,
          code: "payment_persist_failed",
        });
        expect(await (await verify(verifier, null)).json()).toMatchObject({
          verified: true,
        });
        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "payment_persist_failed",
        });
        expect(fixture.methods.has(paymentMethodId)).toBe(false);

        fixture.insertFailure = null;
        expect((await deliverWebhook(fixture)).status).toBe(200);
        expect(fixture.receipts.get(eventId)).toMatchObject({
          processed: true,
          error_message: null,
        });
        expect(fixture.methods.get(paymentMethodId)?.is_default).toBe(false);
        expect(await (await verify(verifier)).json()).toMatchObject({
          verified: true,
        });
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "a failed ownership read cannot confirm a conflict",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.methods.set(paymentMethodId, paymentMethod(otherStudentId));
        fixture.ownerLookupFails = true;
        globalThis.fetch = fixture.fetch;

        expect(await (await verify(verifier)).json()).toEqual({
          verified: false,
          code: "payment_persist_failed",
        });
        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "payment_persist_failed",
        });
        expect(fixture.methods.get(paymentMethodId)?.student_id).toBe(
          otherStudentId,
        );
        expect(fixture.unexpectedRequests).toEqual([]);
      },
    );

    await t.step(
      "Stripe can retry a receipt update after the method is already saved",
      async () => {
        const fixture = new PaymentSetupFixture();
        fixture.receiptUpdateFails = true;

        expect((await deliverWebhook(fixture)).status).toBe(500);
        expect(fixture.receipts.get(eventId)).toEqual({
          processed: false,
          error_message: "setup_intent_receipt_update_failed",
        });
        expect(fixture.methods.get(paymentMethodId)?.student_id).toBe(
          studentId,
        );

        fixture.receiptUpdateFails = false;
        expect((await deliverWebhook(fixture)).status).toBe(200);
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

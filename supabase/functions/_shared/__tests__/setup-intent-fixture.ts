export const studentId = "11111111-1111-4111-8111-111111111111";
export const otherStudentId = "22222222-2222-4222-8222-222222222222";
export const customerId = "cus_synthetic";
export const setupIntentId = "seti_synthetic";
export const paymentMethodId = "pm_synthetic";
export const eventId = "evt_synthetic";
export const dbUrl = "https://db.fixture.invalid";
export const stripeKey = "sk_test_synthetic";
export const serviceRoleKey = "synthetic-service-key";

export type Handler = (request: Request) => Response | Promise<Response>;
type Method = {
  student_id: string;
  stripe_payment_method_id: string;
  is_default: boolean;
};
type Receipt = { processed: boolean; error_message?: string | null };

export function paymentMethod(
  student_id: string,
  stripe_payment_method_id = paymentMethodId,
): Method {
  return { student_id, stripe_payment_method_id, is_default: true };
}

export class PaymentSetupFixture {
  readonly methods = new Map<string, Method>();
  readonly receipts = new Map<string, Receipt>();
  studentMetadata = studentId;
  stripeCustomer = customerId;
  resolvedStudentId: string | null = studentId;
  billingCustomer: string | null = customerId;
  billingLookupFails = false;
  historicalOwner: string | null = null;
  attachedCustomer: string | { id: string } | null | undefined = customerId;
  paymentMethodLookupFails = false;
  paymentMethodReads = 0;
  insertFailure: string | null = null;
  ownerLookupFails = false;
  receiptInsertFails = false;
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
        if (this.paymentMethodLookupFails) {
          return Response.json({
            error: {
              type: "invalid_request_error",
              code: "resource_missing",
              message: "Synthetic Stripe lookup failure",
            },
          }, { status: 404 });
        }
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
        pathname === "/rest/v1/stripe_webhook_events" && method === "POST"
      ) {
        const row = await request.json();
        if (row.stripe_event_id !== eventId || row.processed !== false) {
          this.unexpectedRequests.push("Invalid initial receipt");
          return failure("22000", 400);
        }
        if (this.receiptInsertFails) return failure("08006", 503);
        if (this.receipts.has(eventId)) return failure("23505", 409);
        this.receipts.set(eventId, { processed: false, error_message: null });
        return new Response(null, { status: 201 });
      }

      if (
        pathname === "/rest/v1/stripe_webhook_events" &&
        searchParams.get("stripe_event_id") === `eq.${eventId}`
      ) {
        if (method === "GET") {
          const receipt = this.receipts.get(eventId);
          return json(receipt ? [{ id: "receipt", ...receipt }] : []);
        }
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

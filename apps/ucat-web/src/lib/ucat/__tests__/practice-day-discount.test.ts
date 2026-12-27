/** @jest-environment node */
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@altitutor/shared";
import { maybeGrantPracticeDayDiscount } from "../practice-day-discount";

const mockCreateInvoiceItem = jest.fn();

jest.mock("stripe", () => ({
  __esModule: true,
  default: Object.assign(
    jest.fn(() => ({ invoiceItems: { create: mockCreateInvoiceItem } })),
    { errors: jest.requireActual<typeof Stripe>("stripe").errors },
  ),
}));

describe("maybeGrantPracticeDayDiscount", () => {
  afterEach(() => {
    mockCreateInvoiceItem.mockReset();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([
    {
      scenario: "creates an invoice item with the stored local date",
      retry: null,
    },
    {
      scenario:
        "recovers an item Stripe already created before the wording changed",
      retry: "legacy",
    },
    {
      scenario:
        "does not send legacy wording while Stripe is processing the key",
      retry: "in-flight",
    },
    {
      scenario: "does not credit a replacement subscription for the original subscription's answers",
      retry: null,
      subscriptionReplaced: true,
    },
  ])("$scenario", async ({ retry, subscriptionReplaced }) => {
    jest.useFakeTimers({ doNotFake: ["setTimeout", "clearTimeout"] });
    jest.setSystemTime(new Date("2026-12-16T03:00:00Z"));
    jest.replaceProperty(process, "env", {
      ...process.env,
      STRIPE_SECRET_KEY: "sk_test_fixture",
    });
    mockCreateInvoiceItem.mockResolvedValue({ id: "ii_practice_day" });
    if (retry) {
      mockCreateInvoiceItem.mockRejectedValueOnce(
        new Stripe.errors.StripeIdempotencyError({
          type: "idempotency_error",
          code: retry === "in-flight" ? "idempotency_key_in_use" : undefined,
          message: "Stripe could not process the idempotency key.",
        }),
      );
    }

    const records: Record<string, unknown[]> = {
      students: [{ id: "student", timezone: "America/Los_Angeles" }],
      ucat_subscription_config: [{ min_questions_per_day: 10 }],
      student_ucat_practice_day_credits: [],
      subjects: [{ id: "ucat" }],
      ucat_practice_day_discount_config: [
        { discount_per_day_cents: 200, max_discounts_per_period: 3 },
      ],
      students_billing: [{ stripe_customer_id: "cus_student" }],
    };
    let currentSubscription = "sub_ucat";
    const mockFetch = jest.fn(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const resource = new URL(String(input)).pathname.split("/").at(-1);
        if (resource === "count_submitted_attempts_today") {
          if (subscriptionReplaced) currentSubscription = "sub_replacement";
          return Response.json(10);
        }
        if (resource === "count_submitted_attempts_for_practice_subscription") {
          if (subscriptionReplaced) currentSubscription = "sub_replacement";
          const request = JSON.parse(String(init?.body));
          return Response.json(request.p_stripe_subscription_id === currentSubscription ? 10 : null);
        }
        if (resource === "student_subscriptions") {
          return Response.json([{
            stripe_subscription_id: currentSubscription,
            billing_interval: "week",
            current_period_start: "2026-12-11T00:00:00Z",
            current_period_end: "2026-12-18T00:00:00Z",
          }]);
        }
        if (
          init?.method === "POST" ||
          init?.method === "PATCH" ||
          init?.method === "DELETE"
        ) {
          return new Response(null, { status: 204 });
        }
        if (resource && resource in records) {
          return Response.json(records[resource]);
        }
        throw new Error("Unexpected PostgREST request");
      },
    );
    const supabase = createClient<Database, "public">(
      "https://supabase.example.test",
      "key",
      {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { fetch: mockFetch },
      },
    );

    const didEarn = retry !== "in-flight" && !subscriptionReplaced;
    await expect(
      maybeGrantPracticeDayDiscount(supabase, "student"),
    ).resolves.toEqual({
      earnedDiscount: didEarn,
      discountCents: didEarn ? 200 : 0,
    });

    const subscriptionLookup = mockFetch.mock.calls.find(
      ([url]) => new URL(String(url)).pathname.endsWith("/student_subscriptions"),
    );
    expect(new URL(String(subscriptionLookup?.[0])).searchParams.get("status")).toContain("past_due");

    const countRequest = mockFetch.mock.calls.find(
      ([url]) => new URL(String(url)).pathname.endsWith("/count_submitted_attempts_for_practice_subscription"),
    );
    expect(JSON.parse(String(countRequest?.[1]?.body))).toEqual({
      p_student_id: "student",
      p_timezone: "America/Los_Angeles",
      p_stripe_subscription_id: "sub_ucat",
    });

    const creditInsert = mockFetch.mock.calls.find(
      ([url, init]) =>
        String(url).includes("/student_ucat_practice_day_credits") &&
        init?.method === "POST",
    );
    if (subscriptionReplaced) {
      expect(creditInsert).toBeUndefined();
      expect(mockCreateInvoiceItem).not.toHaveBeenCalled();
      return;
    }
    expect(JSON.parse(String(creditInsert?.[1]?.body))).toMatchObject({
      credit_date: "2026-12-15",
    });
    const invoiceItem = {
      amount: -200,
      currency: "aud",
      customer: "cus_student",
      subscription: "sub_ucat",
    };
    const requestOptions = {
      idempotencyKey: "ucat-practice-day-credit:student:2026-12-15",
    };
    expect(mockCreateInvoiceItem).toHaveBeenCalledTimes(
      retry === "legacy" ? 2 : 1,
    );
    expect(mockCreateInvoiceItem).toHaveBeenNthCalledWith(
      1,
      {
        ...invoiceItem,
        description: "Practice day discount (15 December 2026)",
      },
      requestOptions,
    );
    if (retry === "legacy") {
      expect(mockCreateInvoiceItem).toHaveBeenNthCalledWith(
        2,
        { ...invoiceItem, description: "Practice day discount" },
        requestOptions,
      );
    }
    const creditUpdate = mockFetch.mock.calls.find(
      ([url, init]) =>
        String(url).includes("/student_ucat_practice_day_credits") &&
        init?.method === "PATCH",
    );
    if (didEarn) {
      expect(JSON.parse(String(creditUpdate?.[1]?.body))).toEqual({
        stripe_invoice_item_id: "ii_practice_day",
      });
    } else {
      expect(creditUpdate).toBeUndefined();
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/student_ucat_practice_day_credits"),
        expect.objectContaining({ method: "DELETE" }),
      );
    }
  });
});

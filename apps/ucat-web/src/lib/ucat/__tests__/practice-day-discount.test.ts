/** @jest-environment node */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@altitutor/shared";
import { maybeGrantPracticeDayDiscount } from "../practice-day-discount";

const mockCreateInvoiceItem = jest.fn();

jest.mock("stripe", () => ({
  __esModule: true,
  default: jest.fn(() => ({
    invoiceItems: { create: mockCreateInvoiceItem },
  })),
}));

describe("maybeGrantPracticeDayDiscount", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("puts the stored student-local earned date on the Stripe invoice item", async () => {
    jest.useFakeTimers({ doNotFake: ["setTimeout", "clearTimeout"] });
    jest.setSystemTime(new Date("2026-12-14T14:00:00Z"));
    jest.replaceProperty(process, "env", {
      ...process.env,
      STRIPE_SECRET_KEY: "sk_test_fixture",
    });
    mockCreateInvoiceItem.mockResolvedValue({ id: "ii_practice_day" });

    const records: Record<string, unknown[]> = {
      students: [{ id: "student", timezone: "Australia/Adelaide" }],
      ucat_subscription_config: [{ min_questions_per_day: 10 }],
      student_ucat_practice_day_credits: [],
      subjects: [{ id: "ucat" }],
      student_subscriptions: [
        {
          stripe_subscription_id: "sub_ucat",
          billing_interval: "week",
          current_period_start: "2026-12-11T00:00:00Z",
          current_period_end: "2026-12-18T00:00:00Z",
        },
      ],
      ucat_practice_day_discount_config: [
        { discount_per_day_cents: 200, max_discounts_per_period: 3 },
      ],
      students_billing: [{ stripe_customer_id: "cus_student" }],
    };
    const mockFetch = jest.fn(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const resource = new URL(String(input)).pathname.split("/").at(-1);
        if (resource === "count_submitted_attempts_today") {
          return Response.json(10);
        }
        if (init?.method === "POST" || init?.method === "PATCH") {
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

    await expect(
      maybeGrantPracticeDayDiscount(supabase, "student"),
    ).resolves.toEqual({
      earnedDiscount: true,
      discountCents: 200,
    });

    const creditInsert = mockFetch.mock.calls.find(
      ([url, init]) =>
        String(url).includes("/student_ucat_practice_day_credits") &&
        init?.method === "POST",
    );
    expect(JSON.parse(String(creditInsert?.[1]?.body))).toMatchObject({
      credit_date: "2026-12-15",
    });
    expect(mockCreateInvoiceItem).toHaveBeenCalledTimes(1);
    expect(mockCreateInvoiceItem).toHaveBeenCalledWith(
      {
        amount: -200,
        currency: "aud",
        customer: "cus_student",
        subscription: "sub_ucat",
        description: "Practice day discount (15 December 2026)",
      },
      { idempotencyKey: "ucat-practice-day-credit:student:2026-12-15" },
    );
  });
});

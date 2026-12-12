import { describe, it } from "jsr:@std/testing/bdd";
import { expect } from "jsr:@std/expect";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type Stripe from "npm:stripe@16.6.0";
import { saveInvoiceToDatabase } from "../invoice-creation.ts";
import { processStudentInvoicing } from "../student-processing.ts";

function immediatelyPaidInvoice(): Stripe.Invoice {
  return {
    id: "in_session_paid_from_balance",
    object: "invoice",
    status: "paid",
    number: "AT-0002",
    subtotal: 7_500,
    total: 7_500,
    amount_due: 0,
    amount_paid: 0,
    currency: "aud",
    collection_method: "charge_automatically",
    auto_advance: false,
    hosted_invoice_url: "https://invoice.stripe.test/paid",
    invoice_pdf: "https://invoice.stripe.test/paid.pdf",
    status_transitions: {
      finalized_at: 1_788_867_011,
      paid_at: 1_788_867_011,
      marked_uncollectible_at: null,
      voided_at: null,
    },
  } as Stripe.Invoice;
}

describe("saveInvoiceToDatabase", () => {
  it("persists paid_at when Stripe finalizes an invoice already paid from balance", async () => {
    const insertedRows: Array<Record<string, unknown>> = [];
    const existingQuery = {
      select: () => existingQuery,
      eq: () => existingQuery,
      is: () => existingQuery,
      maybeSingle: () => Promise.resolve({ data: null }),
    };
    const insertedResult = {
      select: () => insertedResult,
      single: () =>
        Promise.resolve({
          data: { id: "invoice-row-id", status: "paid" },
          error: null,
        }),
    };
    const insertQuery = {
      insert: (row: Record<string, unknown>) => {
        insertedRows.push(row);
        return insertedResult;
      },
    };
    let invoicesQueryCount = 0;
    const supabase = {
      from: (table: string) => {
        expect(table).toBe("invoices");
        invoicesQueryCount += 1;
        return invoicesQueryCount === 1 ? existingQuery : insertQuery;
      },
    } as unknown as SupabaseClient;

    await saveInvoiceToDatabase(
      supabase,
      "student-id",
      immediatelyPaidInvoice(),
      "2026-09-09",
    );

    expect(insertedRows[0]?.paid_at).toBe("2026-09-08T11:30:11.000Z");
  });
});

it("holds a reviewed manual charge when the existing Stripe customer has no invoice email", async () => {
  const providerCalls: string[] = [];
  let reservationReleased = false;
  const existingInvoiceItems = {
    select: () => existingInvoiceItems,
    in: () => existingInvoiceItems,
    limit: () => Promise.resolve({ data: [], error: null }),
  };
  const supabase = {
    from(table: string) {
      if (table === "invoice_items") return existingInvoiceItems;
      if (table !== "invoice_session_reservations") {
        throw new Error("Unexpected database table");
      }
      return {
        delete: () => ({
          eq: () => {
            reservationReleased = true;
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
    rpc(name: string) {
      if (name !== "reserve_invoice_sessions") {
        throw new Error("Unexpected database RPC");
      }
      return Promise.resolve({ data: true, error: null });
    },
  } as unknown as SupabaseClient;
  const stripe = {
    customers: {
      retrieve: () => {
        providerCalls.push("read existing customer");
        return Promise.resolve({ email: null });
      },
      update: () => {
        providerCalls.push("update customer email");
        throw new Error("Agent invoice must leave the customer identity alone");
      },
    },
    invoices: {
      create: () => {
        providerCalls.push("create invoice");
        throw new Error("Invoice must wait for Student Billing");
      },
    },
  } as unknown as Stripe;
  const studentId = "fictional-student";
  const startsAt = "2026-12-11T01:00:00Z";
  const result = await processStudentInvoicing({
    supabase,
    stripe,
    studentId,
    invoiceDate: "2026-12-11",
    targetDate: new Date(startsAt),
    studentSessions: [{
      session: {
        id: "fictional-session",
        start_at: startsAt,
        end_at: "2026-12-11T02:00:00Z",
      },
      subject: null,
      sessions_students_id: "fictional-assignment",
      student_id: studentId,
    }],
    pricingByBillingType: {},
    overridesBySubjectAndBilling: {},
    pricingOverrides: [],
    subsidies: [],
    classById: {},
    subjectById: {},
    billingByStudent: {
      [studentId]: {
        student_id: studentId,
        stripe_customer_id: "cus_fictional",
        auto_bill_enabled: false,
        payment_methods: [],
      },
    },
    parentEmailsByStudent: {},
    studentEmailById: { [studentId]: "fictional-student@example.test" },
    isStripeTestKey: true,
    isStripeLiveKey: false,
    billingAdjustment: {
      id: "fictional-adjustment",
      kind: "session_charge",
      amountCents: 6000,
      currency: "AUD",
    },
  });
  expect(result).toMatchObject({
    invoiceId: null,
    customerEmailUnavailable: true,
  });
  expect(providerCalls).toEqual(["read existing customer"]);
  expect(reservationReleased).toBe(true);
});

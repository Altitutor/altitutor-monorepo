import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type Stripe from "npm:stripe@16.6.0";
import { buildInvoiceLifecycleUpdate } from "./invoice-lifecycle-sync.ts";
import { fillInvoiceLinesPagination } from "./invoice-retrieval.ts";
import { getInvoiceSubscriptionId } from "./invoice-subscription.ts";

type StripeReference = string | { id: string } | null | undefined;

function idOf(reference: StripeReference): string | null {
  return typeof reference === "string" ? reference : reference?.id ?? null;
}

export function isStripeDashboardInvoice(invoice: Stripe.Invoice): boolean {
  return invoice.billing_reason === "manual" &&
    invoice.metadata?.type !== "session_invoice" &&
    invoice.metadata?.type !== "admin_manual_invoice" &&
    !getInvoiceSubscriptionId(invoice);
}

export async function syncStripeDashboardInvoice(
  supabase: SupabaseClient,
  stripe: Stripe,
  invoice: Stripe.Invoice,
  dryRun = false,
): Promise<string> {
  if (!isStripeDashboardInvoice(invoice) || invoice.status === "draft" ||
    !invoice.status_transitions?.finalized_at) return "skipped";

  const customerId = idOf(invoice.customer);
  if (!customerId) return "unmapped_customer";

  if (dryRun) {
    const { data, error } = await supabase
      .from("vinternal_student_billing_customers")
      .select("student_id")
      .eq("stripe_customer_id", customerId)
      .maybeSingle();
    if (error) throw new Error(`Could not verify Stripe customer mapping: ${error.message}`);
    return data ? "mapped_customer" : "unmapped_customer";
  }

  const fullInvoice = await fillInvoiceLinesPagination(stripe, invoice);
  const { data, error } = await supabase.rpc("sync_stripe_dashboard_invoice", {
    p_customer_id: customerId,
    p_invoice: {
      ...buildInvoiceLifecycleUpdate(fullInvoice),
      stripe_invoice_id: fullInvoice.id,
      stripe_charge_id: idOf(fullInvoice.charge),
      stripe_payment_intent_id: idOf(fullInvoice.payment_intent),
      voided_at: fullInvoice.status_transitions.voided_at
        ? new Date(fullInvoice.status_transitions.voided_at * 1000).toISOString()
        : null,
    },
    p_lines: fullInvoice.lines.data.map((line) => ({
      stripe_invoice_item_id: line.id,
      amount_cents: line.amount,
      description: line.description?.trim() || "Invoice item",
    })),
  });
  if (error) throw new Error(`Could not import Stripe invoice ${invoice.id}: ${error.message}`);
  return data as string;
}

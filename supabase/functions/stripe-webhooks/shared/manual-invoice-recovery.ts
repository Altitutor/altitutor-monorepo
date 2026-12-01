import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type Stripe from "npm:stripe@16.6.0";
import { buildInvoiceLifecycleUpdate } from "./invoice-lifecycle-sync.ts";

export async function cancelUnpublishedManualInvoice(supabase: SupabaseClient, stripeInvoiceId: string) {
  const { error } = await supabase.rpc("cancel_unpublished_manual_invoice", { p_stripe_invoice_id: stripeInvoiceId });
  if (error) throw error;
}

export async function bindManualInvoiceReference(supabase: SupabaseClient, invoice: Stripe.Invoice) {
  const operationId = invoice.metadata?.manual_operation_id;
  const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  if (invoice.metadata?.type !== "admin_manual_invoice" || !operationId ||
    !/^[a-f0-9-]{36}$/i.test(operationId) || !customerId) return;

  const { error } = await supabase.from("manual_invoice_operations")
    .update({ stripe_invoice_id: invoice.id })
    .eq("id", operationId).eq("stripe_customer_id", customerId)
    .is("stripe_invoice_id", null).is("cancelled_at", null);
  if (error) throw error;
}

/** Recover a finalized manual invoice when Stripe succeeded before the admin request could persist it. */
export async function recoverManualInvoice(
  supabase: SupabaseClient,
  invoice: Stripe.Invoice,
): Promise<void> {
  const operationId = invoice.metadata?.manual_operation_id;
  if (invoice.metadata?.type !== "admin_manual_invoice" ||
    !operationId || !/^[a-f0-9-]{36}$/i.test(operationId) ||
    (invoice.status !== "open" && invoice.status !== "paid" && invoice.status !== "uncollectible")) return;

  const { data: operation, error } = await supabase
    .from("manual_invoice_operations")
    .select("stripe_invoice_id, stripe_customer_id, invoice_id, cancelled_at, request")
    .eq("id", operationId).maybeSingle();
  if (error) throw error;
  if (!operation || operation.invoice_id || operation.cancelled_at) return;
  const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  if (operation.stripe_invoice_id !== invoice.id || operation.stripe_customer_id !== customerId) {
    throw new Error(`Manual invoice ${invoice.id} does not match its stored Stripe reference`);
  }

  const request = operation.request as {
    lines: Array<{ sessionStudentId: string | null; description: string; amountCents: number }>;
  };
  const seen = new Set<number>();
  if (invoice.lines.data.length !== request.lines.length) {
    throw new Error(`Manual invoice ${invoice.id} has a different number of lines from its request`);
  }
  const lines = invoice.lines.data.map((line) => {
    const index = Number(line.metadata?.manual_line_index ?? NaN);
    const requested = request.lines[index];
    if (!requested || seen.has(index) || requested.amountCents !== line.amount) {
      throw new Error(`Manual invoice ${invoice.id} contains an unexpected Stripe line`);
    }
    seen.add(index);
    return {
      stripe_invoice_item_id: line.id,
      amount_cents: line.amount,
      description: requested.description,
      sessions_students_id: requested.sessionStudentId,
    };
  });

  const { error: persistenceError } = await supabase.rpc("complete_manual_invoice", {
    p_id: operationId,
    p_invoice: { ...buildInvoiceLifecycleUpdate(invoice), stripe_invoice_id: invoice.id },
    p_lines: lines,
  });
  if (persistenceError) throw persistenceError;
}

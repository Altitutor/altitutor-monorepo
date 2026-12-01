import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@16.6.0';
import type { StrategyResult } from '../shared/types.ts';
import { getErrorMessage } from '../shared/utils.ts';
import {
  isStripeDashboardInvoice,
  syncStripeDashboardInvoice,
} from '../../stripe-webhooks/shared/dashboard-invoice-sync.ts';

export async function reconcileDashboardInvoices(
  stripe: Stripe,
  supabase: SupabaseClient,
  options: {
    createdFrom: number;
    createdThrough: number;
    startingAfter?: string;
    dryRun: boolean;
  },
) {
  const page = await stripe.invoices.list({
    limit: 100,
    created: { gte: options.createdFrom, lte: options.createdThrough },
    starting_after: options.startingAfter,
  });

  const results: Array<{ invoiceId: string; result: string }> = [];
  for (const invoice of page.data) {
    if (!isStripeDashboardInvoice(invoice) || invoice.status === 'draft') continue;
    try {
      const result = await syncStripeDashboardInvoice(supabase, stripe, invoice, options.dryRun);
      results.push({ invoiceId: invoice.id, result });
    } catch (error) {
      console.error('[reconcile] Stripe Dashboard invoice import failed:', invoice.id, error);
      results.push({ invoiceId: invoice.id, result: 'error' });
    }
  }

  return {
    dryRun: options.dryRun,
    results,
    scanned: page.data.length,
    startingAfter: page.has_more ? page.data.at(-1)?.id ?? null : null,
    createdFrom: options.createdFrom,
    createdThrough: options.createdThrough,
  };
}

export async function reconcileMappedDashboardInvoiceReviews(
  stripe: Stripe,
  supabase: SupabaseClient,
): Promise<StrategyResult> {
  const now = new Date().toISOString();
  const result: StrategyResult = {
    strategy: 'dashboard-invoice-reviews',
    reconciled: [], errors: [], skipped: [], warnings: [],
    date_range: { start: now, end: now },
  };
  const { data: invoices, error } = await supabase.rpc('get_mapped_dashboard_invoice_reviews');
  if (error) throw error;
  for (const invoiceId of invoices as string[]) {
    try {
      const invoice = await stripe.invoices.retrieve(invoiceId);
      const status = await syncStripeDashboardInvoice(supabase, stripe, invoice);
      if (status === 'synced') result.reconciled.push(invoiceId);
      else result.skipped.push(`${invoiceId}: ${status}`);
    } catch (error) {
      result.errors.push(`${invoiceId}: ${getErrorMessage(error)}`);
    }
  }
  return result;
}

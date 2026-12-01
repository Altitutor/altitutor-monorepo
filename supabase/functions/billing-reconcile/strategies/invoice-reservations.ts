import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';
import {
  bindManualInvoiceReference,
  cancelUnpublishedManualInvoice,
  recoverManualInvoice,
} from '../../stripe-webhooks/shared/manual-invoice-recovery.ts';
import { retrieveInvoiceWithLines } from '../../stripe-webhooks/shared/invoice-retrieval.ts';
import type { StrategyResult } from '../shared/types.ts';
import { getErrorMessage } from '../shared/utils.ts';

export async function reconcileInvoiceReservations(
  stripe: Stripe,
  supabase: SupabaseClient,
): Promise<StrategyResult> {
  const now = new Date();
  const cutoff = new Date(now.valueOf() - 15 * 60 * 1000).toISOString();
  const result: StrategyResult = {
    strategy: 'invoice-reservations',
    reconciled: [], errors: [], skipped: [], warnings: [],
    date_range: { start: '', end: cutoff },
  };
  const { error: expiredRunnerError } = await supabase.rpc('settle_expired_unbound_invoice_claims');
  if (expiredRunnerError) throw expiredRunnerError;

  const { data: reservations, error } = await supabase.from('invoice_session_reservations')
    .select('operation_id, stripe_invoice_id, origin')
    .lt('created_at', cutoff);
  if (error) throw error;

  const { data: operations, error: operationError } = await supabase.from('manual_invoice_operations')
    .select('id, stripe_customer_id, stripe_invoice_id, created_at')
    .is('invoice_id', null).is('cancelled_at', null).lt('created_at', cutoff);
  if (operationError) throw operationError;

  const knownRunnerInvoices = new Set<string>();
  for (const reservation of reservations) {
    if (reservation.origin !== 'session_runner') continue;
    if (reservation.stripe_invoice_id) knownRunnerInvoices.add(reservation.stripe_invoice_id);
    else result.warnings.push(`Runner operation ${reservation.operation_id} has no confirmed Stripe reference`);
  }

  const knownManualInvoices = new Set<string>();
  for (const operation of operations) {
    if (operation.stripe_invoice_id) {
      knownManualInvoices.add(operation.stripe_invoice_id);
      continue;
    }
    try {
      const possible = await stripe.invoices.list({
        customer: operation.stripe_customer_id,
        created: { gte: Math.floor(Date.parse(operation.created_at) / 1000) },
        limit: 100,
      });
      const matches = possible.data.filter((invoice) =>
        invoice.metadata?.type === 'admin_manual_invoice' && invoice.metadata?.manual_operation_id === operation.id);
      if (matches.length === 1 && !possible.has_more) {
        await bindManualInvoiceReference(supabase, matches[0]);
        knownManualInvoices.add(matches[0].id);
      } else if (matches.length === 0 && !possible.has_more && now.valueOf() - Date.parse(operation.created_at) > 23 * 60 * 60 * 1000) {
        const { error } = await supabase.rpc('settle_expired_unbound_invoice_claims', { p_manual_operation_id: operation.id });
        if (error) throw error;
        result.reconciled.push(operation.id);
      } else {
        result.warnings.push(`Manual operation ${operation.id} has no uniquely confirmed Stripe invoice`);
      }
    } catch (error) {
      result.errors.push(`Manual operation ${operation.id}: ${getErrorMessage(error)}`);
    }
  }

  for (const invoiceId of new Set([...knownRunnerInvoices, ...knownManualInvoices])) {
    try {
      let invoice: Stripe.Invoice | undefined;
      try {
        invoice = await retrieveInvoiceWithLines(stripe, invoiceId);
      } catch (error) {
        if (!(error instanceof Stripe.errors.StripeInvalidRequestError) || error.code !== 'resource_missing') throw error;
      }

      if (invoice?.status === 'draft') {
        result.warnings.push(`Stripe invoice ${invoiceId} is still a draft with a billing reservation`);
        continue;
      }
      const cancelled = !invoice || (invoice.status === 'void' && invoice.amount_paid === 0);
      if (knownManualInvoices.has(invoiceId)) {
        if (cancelled || !invoice) await cancelUnpublishedManualInvoice(supabase, invoiceId);
        else if (invoice.status === 'open' || invoice.status === 'paid' || invoice.status === 'uncollectible') {
          await recoverManualInvoice(supabase, invoice);
        } else {
          result.warnings.push(`Manual invoice ${invoiceId} needs payment reconciliation before releasing its sessions`);
          continue;
        }
        result.reconciled.push(invoiceId);
      } else {
        const { data: released, error } = await supabase.rpc('settle_runner_invoice_reservations', {
          p_stripe_invoice_id: invoiceId,
          p_cancelled: cancelled,
        });
        if (error) throw error;
        if (released) result.reconciled.push(invoiceId);
        else result.warnings.push(`Runner invoice ${invoiceId} still needs its matching Student Session lines`);
      }
    } catch (error) {
      result.errors.push(`Stripe invoice ${invoiceId}: ${getErrorMessage(error)}`);
    }
  }
  return result;
}

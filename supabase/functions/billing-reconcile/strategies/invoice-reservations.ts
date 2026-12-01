import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';
import {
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
  const { data: reservations, error } = await supabase.from('invoice_session_reservations')
    .select('operation_id, stripe_invoice_id, origin')
    .lt('created_at', cutoff);
  if (error) throw error;

  const { data: operations, error: operationError } = await supabase.from('manual_invoice_operations')
    .select('id, stripe_invoice_id')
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
    if (operation.stripe_invoice_id) knownManualInvoices.add(operation.stripe_invoice_id);
    else result.warnings.push(`Manual operation ${operation.id} has no confirmed Stripe reference`);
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

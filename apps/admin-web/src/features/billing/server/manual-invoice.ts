import 'server-only';
import Stripe from 'stripe';
import { assertMailboxRecipients, buildInvoiceNotificationEmail } from '@altitutor/email';
import type { Tables } from '@altitutor/shared';
import { sendOperationalEmail } from '@/features/email/server/operational';
import { getMailboxPolicy } from '@/features/email/server/config';
import { supabaseAdmin } from '@/shared/lib/supabase/server/admin';
import type { ManualInvoiceRequest } from '../manual-invoice';
import { createStripePaymentPlan, stripePaymentPlansVersion, supportsStripePaymentPlans } from './stripe-payment-plans';

type BillingClient = NonNullable<typeof supabaseAdmin>;
type BillingCustomer = Pick<Tables<'students_billing'>, 'stripe_customer_id' | 'invoice_email_to_parents' | 'invoice_email_to_student'>;
type InvoiceOperation = Tables<'manual_invoice_operations'>;

const MAX_STRIPE_REPLAY_AGE = 23 * 60 * 60_000;

export class ManualInvoiceConflict extends Error {}

function stripeId(value: string | { id: string } | null): string | null {
  return typeof value === 'string' ? value : value?.id ?? null;
}

export async function loadManualInvoiceRecipientEmails(db: BillingClient, studentId: string, billing: BillingCustomer) {
  const [student, parents] = await Promise.all([
    db.from('students').select('email').eq('id', studentId).is('deleted_at', null).single(),
    db.from('parents_students').select('parent:parents(email)').eq('student_id', studentId),
  ]);
  if (student.error || parents.error) throw new Error('Could not resolve invoice recipients');
  const recipients = [
    ...(billing.invoice_email_to_student ?? true ? [student.data.email] : []),
    ...(billing.invoice_email_to_parents ?? true ? parents.data.map(({ parent }) => parent?.email) : []),
  ];
  return [...new Set(recipients.flatMap((email) => email?.trim() ? [email.trim().toLowerCase()] : []))].sort();
}

async function saveStripeInvoiceReference(db: BillingClient, operation: InvoiceOperation, stripeInvoice: Stripe.Invoice) {
  if (stripeId(stripeInvoice.customer) !== operation.stripe_customer_id ||
    stripeInvoice.metadata?.manual_operation_id !== operation.id) {
    throw new Error('Stripe invoice does not belong to this billing operation');
  }
  const { error } = await db.from('manual_invoice_operations')
    .update({ stripe_invoice_id: stripeInvoice.id }).eq('id', operation.id).is('cancelled_at', null)
    .or(`stripe_invoice_id.is.null,stripe_invoice_id.eq.${stripeInvoice.id}`)
    .select('id').single();
  if (error) throw error;
}

async function persistManualInvoice(
  db: BillingClient,
  stripe: Stripe,
  operation: InvoiceOperation,
  request: ManualInvoiceRequest,
  invoice: Stripe.Invoice,
) {
  const lines = await stripe.invoices.listLineItems(invoice.id, { limit: 100 }).autoPagingToArray({ limit: request.lines.length + 1 });
  const seen = new Set<number>();
  if (lines.length !== request.lines.length) throw new Error('Stripe invoice has unexpected lines');
  const records = lines.map((line) => {
    const lineIndex = Number(line.metadata?.manual_line_index ?? NaN);
    const requested = request.lines[lineIndex];
    if (!requested || seen.has(lineIndex) || requested.amountCents !== line.amount)
      throw new Error('Stripe invoice line differs from the confirmed request');
    seen.add(lineIndex);
    return {
      stripe_invoice_item_id: line.id,
      sessions_students_id: requested.sessionStudentId,
      amount_cents: line.amount,
      description: requested.description,
    };
  });

  const { data, error } = await db.rpc('complete_manual_invoice', {
    p_id: operation.id,
    p_invoice: {
      stripe_invoice_id: invoice.id,
      stripe_invoice_number: invoice.number,
      status: invoice.status,
      subtotal_cents: invoice.subtotal,
      total_cents: invoice.total,
      amount_due_cents: invoice.amount_due,
      amount_paid_cents: invoice.amount_paid,
      amount_paid_from_balance_cents: Math.max(0, invoice.total - invoice.amount_due),
      currency: invoice.currency,
      collection_method: invoice.collection_method,
      auto_advance: invoice.auto_advance ?? false,
      hosted_invoice_url: invoice.hosted_invoice_url ?? null,
      invoice_pdf: invoice.invoice_pdf ?? null,
      stripe_due_at: invoice.due_date ? new Date(invoice.due_date * 1000).toISOString() : null,
      finalized_at: invoice.status_transitions.finalized_at
        ? new Date(invoice.status_transitions.finalized_at * 1000).toISOString() : null,
      paid_at: invoice.status_transitions.paid_at
        ? new Date(invoice.status_transitions.paid_at * 1000).toISOString() : null,
    },
    p_lines: records,
  });
  if (error) throw error;
  return data;
}

export async function issueManualInvoice(
  db: BillingClient,
  stripe: Stripe,
  request: ManualInvoiceRequest,
  actorStaffId: string,
  billing: BillingCustomer,
) {
  const customerId = billing.stripe_customer_id;
  if (!customerId) throw new ManualInvoiceConflict('Link the student to their Stripe billing customer first.');

  const to = request.to;
  const cc = [...new Set(request.cc.map((email) => email.toLowerCase()))].filter((email) => !to.includes(email));
  if (cc.length && !to.length) throw new ManualInvoiceConflict('Set a billing recipient before adding CC addresses.');
  if (to.length || cc.length) assertMailboxRecipients(getMailboxPolicy(), { to, cc });
  const customer = await stripe.customers.retrieve(customerId);
  if (customer.deleted || (request.collection !== 'charge_automatically' && !customer.email)) {
    throw new ManualInvoiceConflict('The Stripe customer must have a billing email to request payment.');
  }
  const paymentMethodId = request.collection === 'charge_automatically' ? request.paymentMethodId : null;
  if (paymentMethodId) {
    const method = await stripe.paymentMethods.retrieve(paymentMethodId);
    if (stripeId(method.customer) !== customerId || method.type !== 'card') {
      throw new ManualInvoiceConflict('The saved card is unavailable for this Stripe customer.');
    }
  }

  if (request.installments && !await supportsStripePaymentPlans(stripe))
    throw new ManualInvoiceConflict('Stripe Payment Plans is unavailable for this account.');

  const storedRequest = { ...request, cc };
  const { data: operation, error: beginError } = await db.rpc('begin_manual_invoice', {
    p_id: request.id,
    p_student_id: request.studentId,
    p_actor_staff_id: actorStaffId,
    p_stripe_customer_id: customerId,
    p_request: storedRequest,
    p_sessions: request.lines.flatMap((line) => line.sessionStudentId ?? []),
  });
  if (beginError?.code === 'P0001') throw new ManualInvoiceConflict(beginError.message);
  if (beginError || !operation) throw beginError ?? new Error('Invoice operation was not recorded');

  const key = `manual-invoice/${operation.id}`;
  const canReplay = Date.now() - Date.parse(operation.created_at) < MAX_STRIPE_REPLAY_AGE;
  const providerOptions = request.installments ? { apiVersion: stripePaymentPlansVersion } : {};
  let invoice: Stripe.Invoice;
  if (operation.stripe_invoice_id) {
    invoice = await stripe.invoices.retrieve(operation.stripe_invoice_id);
  } else {
    if (!canReplay) throw new Error('The Stripe outcome requires staff reconciliation');
    invoice = await stripe.invoices.create({
      customer: customerId,
      collection_method: request.collection === 'charge_automatically' ? 'charge_automatically' : 'send_invoice',
      ...(paymentMethodId ? { default_payment_method: paymentMethodId } : { days_until_due: request.terms }),
      description: request.memo || undefined,
      auto_advance: false,
      pending_invoice_items_behavior: 'exclude',
      metadata: { type: 'admin_manual_invoice', manual_operation_id: operation.id },
    }, { ...providerOptions, idempotencyKey: `${key}/draft` });
    await saveStripeInvoiceReference(db, operation, invoice);
  }
  if (stripeId(invoice.customer) !== customerId || invoice.metadata?.manual_operation_id !== operation.id)
    throw new Error('Stripe invoice does not belong to this billing operation');

  if (invoice.status === 'draft') {
    if (!canReplay) throw new Error('The Stripe draft requires staff reconciliation');
    for (const [index, line] of request.lines.entries()) {
      await stripe.invoiceItems.create({
        invoice: invoice.id,
        customer: customerId,
        currency: 'aud',
        amount: line.amountCents,
        description: line.description,
        metadata: { manual_line_index: String(index) },
      }, { ...providerOptions, idempotencyKey: `${key}/line/${index}` });
    }
    if (request.installments) await createStripePaymentPlan(stripe, invoice.id, request.installments, `${key}/payment-plan`);
    invoice = await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false }, {
      ...providerOptions, idempotencyKey: `${key}/finalize`,
    });
  }

  const invoiceId = operation.invoice_id ?? await persistManualInvoice(db, stripe, operation, request, invoice);
  let paymentWarning: string | null = null;
  if (paymentMethodId && invoice.status === 'open') {
    const confirmedTotal = request.lines.reduce((sum, line) => sum + line.amountCents, 0);
    if (invoice.amount_due > confirmedTotal || !canReplay) {
      paymentWarning = 'Payment requires review in Stripe. The invoice was issued.';
    } else {
      try {
        invoice = await stripe.invoices.pay(invoice.id, {
          payment_method: paymentMethodId,
          off_session: true,
        }, { idempotencyKey: `${key}/pay` });
      } catch (error) {
        if (!(error instanceof Stripe.errors.StripeCardError)) throw error;
        paymentWarning = 'Stripe could not charge the saved card. The invoice is still payable.';
      }
    }
  }

  if (paymentMethodId && invoice.status === 'paid') {
    const paidAt = invoice.status_transitions.paid_at;
    const { error } = await db.from('invoices').update({
      status: 'paid',
      amount_paid_cents: invoice.amount_paid,
      paid_at: paidAt ? new Date(paidAt * 1000).toISOString() : null,
    }).eq('id', invoiceId).eq('status', 'open').is('deleted_at', null);
    if (error) throw error;
  }

  let emailWarning: string | null = null;
  if (!to.length) {
    emailWarning = 'No invoice email recipients are configured for this student.';
  } else if ((invoice.status === 'open' || invoice.status === 'paid') && invoice.hosted_invoice_url && invoice.invoice_pdf) {
    try {
      const paid = invoice.status === 'paid';
      const email = buildInvoiceNotificationEmail({
        invoiceNumber: invoice.number ?? invoice.id,
        invoiceDate: new Date((invoice.status_transitions.finalized_at ?? invoice.created) * 1000).toISOString(),
        dueDate: invoice.due_date ? new Date(invoice.due_date * 1000).toISOString() : 'N/A',
        amount: `AUD $${((paid ? invoice.amount_paid : invoice.amount_remaining) / 100).toFixed(2)}`,
        paid,
        lineItems: request.lines.map(({ description, amountCents }) => ({
          description,
          amount: `AUD $${(amountCents / 100).toFixed(2)}`,
        })),
        hostedInvoiceUrl: invoice.hosted_invoice_url,
        invoicePdfUrl: invoice.invoice_pdf,
        installments: request.installments ?? undefined,
      });
      const deliveries = cc.length ? [to] : to.map((recipient) => [recipient]);
      const results = await Promise.allSettled(deliveries.map((recipients) => sendOperationalEmail({
        to: recipients, cc, email, actorStaffId,
        idempotencyKey: cc.length ? `${key}/email` : `${key}/email/${recipients[0]}`,
        links: [{ type: 'student', id: request.studentId }, { type: 'invoice', id: invoiceId }],
      })));
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    } catch (error) {
      console.error('Manual invoice email delivery failed', { operationId: operation.id, error });
      emailWarning = 'The invoice was issued. Check invoice email delivery before sending another copy.';
    }
  } else {
    emailWarning = 'The invoice email needs review because its Stripe links or payment status are unavailable.';
  }

  const { error: finishError } = await db.from('manual_invoice_operations')
    .update({ post_issue_finished_at: new Date().toISOString() })
    .eq('id', operation.id).is('post_issue_finished_at', null);
  if (finishError) throw finishError;

  return {
    invoiceId,
    status: invoice.status,
    invoicePdf: invoice.invoice_pdf ?? null,
    hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
    paymentWarning,
    emailWarning,
  };
}

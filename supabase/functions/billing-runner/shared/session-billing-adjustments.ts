import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';
import {
  loadBillingInfo,
  loadBillingPricing,
  loadClasses,
  loadPricingOverrides,
  loadStudentEmails,
  loadSubjects,
  loadSubsidies,
} from './data-loading.ts';
import { deferredInvoiceAttemptKey, DeferredInvoiceReviewError, processStudentInvoicing, recoverDeferredInvoice, reviewedInvoiceAttemptKey } from './student-processing.ts';
import type { DeferredInvoiceAttempt } from './student-processing.ts';
import { deleteOwnedSessionDraft, DraftOwnershipReviewError, saveInvoiceItemsToDatabase, saveInvoiceToDatabase } from './invoice-creation.ts';
import { retrieveInvoiceWithLines } from '../../stripe-webhooks/shared/invoice-retrieval.ts';
import { getAdelaideDateString } from './utils.ts';
import { buildRestorationBillingContext, buildSessionCreditNoteCommand } from './session-billing-adjustment-policy.ts';
import { buildCreditNoteNotificationEmail } from '../../_shared/email.generated.ts';
import { operationalMailboxConfigured, sendOperationalEdgeEmail } from '../../_shared/operational-mail.ts';
import type { OperationalMailDiagnostic } from '../../../../packages/email/src/operational-mail-diagnostic.ts';

interface StoredCreditNoteCommand {
  idempotencyKey: string;
  params: ReturnType<typeof buildSessionCreditNoteCommand>['params'];
  invoiceId: string;
  studentId: string;
  sourceInvoiceItemId: string;
}

class TerminalCreditNoteError extends Error {}
class TerminalBillingReviewError extends Error {}
class IssuedCreditNotificationError extends Error {}

interface ReviewedCredit {
  invoice: string;
  invoiceStatus: 'draft' | 'open' | 'paid';
  stripeInvoiceId: string;
  currency: string;
  sourceLine: string;
  sourceStripeLineId: string;
  sourceLineCents: number;
  feeLines: Array<{ id: string; amount_cents: number; stripe_invoice_item_id: string }>;
  amountCents: number;
}

interface ReviewedCreditPrerequisite {
  creditNoteId: string;
  invoiceId: string | null;
  amountCents: number;
  currency: string;
}

interface ReviewedBillingDispatch {
  proposalId: string;
  studentId: string;
  studentEmail: string | null;
  parentEmails: string[];
  billing: Awaited<ReturnType<typeof loadBillingInfo>>[string] | null;
  charge: { amountCents: number; currency: string } | null;
  credit: ReviewedCredit | null;
  prerequisiteCredits: ReviewedCreditPrerequisite[] | null;
  session: AdjustmentSession | null;
}

interface SessionBillingAdjustment {
  id: string;
  sessions_students_id: string;
  kind: 'credit_note' | 'session_charge' | 'restoration_charge';
  source_invoice_item_id: string | null;
  source_credit_note_id: string | null;
  amount_cents: number | null;
  currency: string;
  reason_category: string;
  reason_note: string | null;
  created_by: string | null;
  idempotency_key: string;
  attempt_count: number;
  stripe_credit_note_request_version: number | null;
  stripe_credit_note_command: StoredCreditNoteCommand | null;
  stripe_credit_note_requested_at: string | null;
  admin_agent_billing_review?: unknown;
  depends_on_adjustment_id?: string | null;
  additional_dependency_id?: string | null;
  reviewed_stripe_invoice_id?: string | null;
  reviewed_draft_deletion_pending?: boolean;
  reviewed_draft_hold_reason?: string | null;
  reviewed_invoice_create_requested_at?: string | null;
  deferred_invoice_attempt?: DeferredInvoiceAttempt | null;
  reviewed_issued_invoice?: {
    stripeInvoiceId: string;
    matchesApproval: boolean;
    collectionUncollectible?: boolean;
    collectionHeld?: boolean;
    collectionHoldReason?: string;
  } | null;
}

interface AdjustmentSessionStudent {
  id: string;
  session_id: string;
  student_id: string;
}

interface AdjustmentSession {
  id: string;
  start_at: string;
  end_at: string;
  subject_id: string | null;
  class_id: string | null;
  billing_type: string | null;
}

async function loadReviewedBillingDispatch(
  supabase: SupabaseClient,
  adjustment: SessionBillingAdjustment,
): Promise<ReviewedBillingDispatch | null> {
  if (!adjustment.admin_agent_billing_review) return null;
  const { data, error } = await supabase.rpc('get_admin_agent_billing_dispatch', {
    p_adjustment: adjustment.id,
  });
  if (error?.code === 'PT409') throw new TerminalBillingReviewError(error.message);
  if (error) throw new Error(error.message);
  const route = data as ReviewedBillingDispatch | null;
  if (!route || (adjustment.kind === 'session_charge' && (!route.session || !route.charge ||
    typeof route.proposalId !== 'string' || !route.proposalId)) ||
    (adjustment.kind === 'credit_note' && !route.credit)) {
    throw new TerminalBillingReviewError('The reviewed billing adjustment is unavailable.');
  }
  return route;
}

async function requireInvoiceWithoutOpenDispute(stripe: Stripe, invoice: Stripe.Invoice, hold: string) {
  const charge = typeof invoice.charge === 'string' ? await stripe.charges.retrieve(invoice.charge) : invoice.charge;
  if (!charge?.disputed) return;
  // A win restores paid status in the native webhook workflow.
  let confirmedWin = false;
  for await (const dispute of stripe.disputes.list({ charge: charge.id, limit: 100 })) {
    if (dispute.status !== 'won') throw new TerminalBillingReviewError(hold);
    confirmedWin = true;
  }
  if (!confirmedWin) throw new TerminalBillingReviewError(hold);
}

async function verifyCreditPrerequisites(
  stripe: Stripe,
  loadPrerequisites: () => Promise<ReviewedCreditPrerequisite[]>,
) {
  const prerequisites = await loadPrerequisites();
  if (!prerequisites.length) return;

  const mismatch = 'A required Stripe credit changed. Review Billing Adjustments before collecting the replacement charge.';
  for (const expected of prerequisites) {
    if (!expected.invoiceId) throw new TerminalBillingReviewError(mismatch);
    const credit = await stripe.creditNotes.retrieve(expected.creditNoteId).catch((error: unknown) => {
      if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing') {
        throw new TerminalBillingReviewError(mismatch);
      }
      throw error;
    });
    const invoiceId = typeof credit.invoice === 'string' ? credit.invoice : credit.invoice.id;
    if (credit.id !== expected.creditNoteId || credit.status !== 'issued' || invoiceId !== expected.invoiceId ||
      credit.amount !== expected.amountCents || credit.currency.toLowerCase() !== expected.currency) {
      throw new TerminalBillingReviewError(mismatch);
    }
    const invoice = await stripe.invoices.retrieve(expected.invoiceId, { expand: ['charge'] }).catch((error: unknown) => {
      if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing') {
        throw new TerminalBillingReviewError(mismatch);
      }
      throw error;
    });
    const review = 'Review Billing Adjustments before collecting the replacement charge.';
    if (invoice.id !== expected.invoiceId || invoice.currency.toLowerCase() !== expected.currency ||
      (invoice.status !== 'open' && invoice.status !== 'paid')) {
      throw new TerminalBillingReviewError(
        invoice.status === 'uncollectible' ? 'The original Stripe invoice is uncollectible. ' + review : mismatch,
      );
    }
    await requireInvoiceWithoutOpenDispute(stripe, invoice, 'The original Stripe payment is disputed. ' + review);
  }
  // Webhook or payment state can change while the provider evidence loads.
  const current = await loadPrerequisites();
  if (JSON.stringify(current) !== JSON.stringify(prerequisites)) {
    throw new TerminalBillingReviewError(mismatch);
  }
}

async function verifyReviewedCreditPrerequisites(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
) {
  await verifyCreditPrerequisites(stripe, async () =>
    (await loadReviewedBillingDispatch(supabase, adjustment))?.prerequisiteCredits ?? []);
}

async function getProviderCreditDependencyHold(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
) {
  if (!adjustment.depends_on_adjustment_id && !adjustment.additional_dependency_id) return null;
  try {
    await verifyCreditPrerequisites(stripe, async () => {
      const { data, error } = await supabase.rpc('get_session_billing_credit_dispatch', { p_adjustment: adjustment.id });
      if (error) throw error;
      const snapshot = data as { hold: string | null; credits: ReviewedCreditPrerequisite[] } | null;
      if (!snapshot || !Array.isArray(snapshot.credits)) {
        throw new TerminalBillingReviewError('The required credit evidence is unavailable. Review Billing Adjustments.');
      }
      if (snapshot.hold) throw new TerminalBillingReviewError(snapshot.hold);
      return snapshot.credits;
    });
    return null;
  } catch (error) {
    if (error instanceof TerminalBillingReviewError) return error.message;
    throw error;
  }
}

async function settleInvoiceReservation(
  supabase: SupabaseClient,
  invoiceId: string,
  cancelled: boolean,
) {
  const { error } = await supabase.rpc('settle_runner_invoice_reservations', {
    p_stripe_invoice_id: invoiceId,
    p_cancelled: cancelled,
  });
  if (error) throw error;
}

async function readReservedReviewedInvoice(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
): Promise<Stripe.Invoice | null> {
  const reviewedInvoiceId = adjustment.reviewed_issued_invoice?.stripeInvoiceId ?? adjustment.reviewed_stripe_invoice_id;
  if (reviewedInvoiceId) {
    try {
      return await retrieveInvoiceWithLines(stripe, reviewedInvoiceId, ['payment_intent']);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing') {
        if (adjustment.reviewed_draft_deletion_pending && !adjustment.reviewed_issued_invoice) return null;
        throw new TerminalBillingReviewError('The original Stripe invoice is unavailable. Review its saved provider reference.');
      }
      throw error;
    }
  }

  const { data, error } = await supabase.from('invoice_session_reservations')
    .select('stripe_invoice_id')
    .eq('operation_id', adjustment.id)
    .eq('origin', 'session_runner')
    .eq('sessions_students_id', adjustment.sessions_students_id)
    .maybeSingle();
  if (error) throw error;
  if (!data?.stripe_invoice_id) return recoverUnacknowledgedReviewedDraft(supabase, stripe, adjustment);

  try {
    return await retrieveInvoiceWithLines(stripe, data.stripe_invoice_id, ['payment_intent']);
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError) || error.code !== 'resource_missing') throw error;
    await settleInvoiceReservation(supabase, data.stripe_invoice_id, true);
    return recoverUnacknowledgedReviewedDraft(supabase, stripe, adjustment);
  }
}

const REVIEWED_CREATE_RECONCILIATION = 'The reviewed Stripe draft creation needs Billing Adjustments reconciliation.';

function reviewedCreateReplayExpired(requestedAt: string | null | undefined) {
  return Boolean(requestedAt && Date.now() - Date.parse(requestedAt) >= 23 * 60 * 60 * 1000);
}

async function recoverUnacknowledgedReviewedDraft(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
) {
  const requestedAt = adjustment.reviewed_invoice_create_requested_at;
  if (!requestedAt) return null;
  const approval = adjustment.admin_agent_billing_review as { proposal?: string; customerId?: string };
  if (!approval.proposal || !approval.customerId) {
    throw new TerminalBillingReviewError(REVIEWED_CREATE_RECONCILIATION);
  }
  const key = reviewedInvoiceAttemptKey(adjustment.id, approval.proposal);
  const requestedUnixMs = Date.parse(requestedAt);
  let foundId: string | undefined;
  for await (const invoice of stripe.invoices.list({ customer: approval.customerId,
    created: { gte: Math.floor(requestedUnixMs / 1000) - 60 }, limit: 100 })) {
    if (invoice.metadata?.session_billing_attempt !== key) continue;
    if (foundId) throw new TerminalBillingReviewError(REVIEWED_CREATE_RECONCILIATION);
    foundId = invoice.id;
  }
  if (!foundId) {
    if (reviewedCreateReplayExpired(requestedAt)) {
      throw new TerminalBillingReviewError(REVIEWED_CREATE_RECONCILIATION);
    }
    return null;
  }
  const { data, error } = await supabase.from('session_billing_adjustments')
    .update({ reviewed_stripe_invoice_id: foundId }).eq('id', adjustment.id)
    .eq('status', 'processing').eq('attempt_count', adjustment.attempt_count)
    .is('reviewed_stripe_invoice_id', null).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('The reviewed draft recovery lost its processing claim.');
  adjustment.reviewed_stripe_invoice_id = foundId;
  return retrieveInvoiceWithLines(stripe, foundId, ['payment_intent']);
}

function reviewedAutomaticInvoiceEvidence(adjustment: SessionBillingAdjustment, invoice: Stripe.Invoice) {
  const reviewed = adjustment.admin_agent_billing_review as {
    student: string;
    customerId: string;
    paymentMethodId: string;
    price: { charge: { amountCents: number; currency: string }; session: { id: string; startAt: string } };
  };
  const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
  const matching = invoice.lines.data.filter((line) =>
    line.metadata?.billing_adjustment_id === adjustment.id &&
    line.metadata?.sessions_students_id === adjustment.sessions_students_id &&
    line.metadata?.student_id === reviewed.student && line.metadata?.session_id === reviewed.price.session.id);
  const [line] = matching;
  const itemId = typeof line?.invoice_item === 'string' ? line.invoice_item : line?.invoice_item?.id;
  const canReconcileLine = ['open', 'paid', 'uncollectible'].includes(invoice.status ?? '');
  const confirmedLine = customerId === reviewed.customerId && matching.length === 1 && itemId && line;

  const configuredCard = typeof invoice.default_payment_method === 'string'
    ? invoice.default_payment_method : invoice.default_payment_method?.id;
  const payment = typeof invoice.payment_intent === 'object' ? invoice.payment_intent?.payment_method : null;
  const collectedCard = typeof payment === 'string' ? payment : payment?.id;
  const { amountCents, currency } = reviewed.price.charge;
  const creditBalance = Math.min(0, invoice.starting_balance ?? 0);
  const collectibleAmount = Math.max(0, amountCents + creditBalance);
  const matchesApproval = Boolean(canReconcileLine && confirmedLine &&
    adjustment.reviewed_issued_invoice?.matchesApproval !== false &&
    invoice.collection_method === 'charge_automatically' &&
    configuredCard === reviewed.paymentMethodId && Boolean(configuredCard) &&
    (!collectedCard || collectedCard === configuredCard) &&
    invoice.lines.data.length === 1 && invoice.total === amountCents && line.amount === amountCents &&
    invoice.amount_due === collectibleAmount && invoice.amount_paid <= collectibleAmount &&
    invoice.currency.toUpperCase() === currency.toUpperCase() && line.currency.toUpperCase() === currency.toUpperCase());

  return { reviewed, canReconcileLine, confirmedLine: confirmedLine ? { line, itemId } : null, matchesApproval, collectibleAmount };
}

async function completeReviewedAutomaticCharge(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
  invoice: Stripe.Invoice,
): Promise<boolean> {
  let evidence = reviewedAutomaticInvoiceEvidence(adjustment, invoice);
  const paused = () => invoice.status === 'open' && invoice.auto_advance === false && !invoice.attempted;
  const collectionMarker = 'admin_agent_collection_adjustment_id';
  let collectionHold = adjustment.reviewed_draft_deletion_pending
    ? (adjustment.reviewed_draft_hold_reason ??
      'The reviewed draft finalized while its deletion was pending. Reconcile the saved invoice.')
    : adjustment.reviewed_issued_invoice?.collectionHeld
      ? (adjustment.reviewed_issued_invoice.collectionHoldReason ??
        'The finalized invoice needs review before automatic collection.') : null;
  if (paused() && !collectionHold) {
    invoice = await retrieveInvoiceWithLines(stripe, invoice.id, ['payment_intent']);
    evidence = reviewedAutomaticInvoiceEvidence(adjustment, invoice);
    if (paused()) {
      const { reviewed, matchesApproval, collectibleAmount } = evidence;
      if (!matchesApproval || collectibleAmount <= 0 || invoice.amount_remaining !== collectibleAmount ||
        invoice.metadata?.[collectionMarker]) {
        collectionHold = 'The finalized invoice needs review before automatic collection.';
      } else {
        try {
          await verifyReviewedCreditPrerequisites(supabase, stripe, adjustment);
        } catch (error) {
          if (!(error instanceof TerminalBillingReviewError)) throw error;
          collectionHold = error.message;
        }
        if (!collectionHold) {
          // Stripe finalized the amounts while collection was paused. Pin the
          // reviewed card in the same update that enables collection.
          await stripe.invoices.update(invoice.id, {
            auto_advance: true,
            default_payment_method: reviewed.paymentMethodId,
            metadata: { [collectionMarker]: adjustment.id },
          }, { idempotencyKey: 'admin-agent-collection:' + adjustment.id });
          invoice = await retrieveInvoiceWithLines(stripe, invoice.id, ['payment_intent']);
          evidence = reviewedAutomaticInvoiceEvidence(adjustment, invoice);
          if (paused()) collectionHold = 'The finalized invoice needs review before automatic collection.';
        }
      }
    }
  }

  const { reviewed, canReconcileLine, confirmedLine, matchesApproval } = evidence;
  const uncollectible = invoice.status === 'uncollectible' || adjustment.reviewed_issued_invoice?.collectionUncollectible === true;
  // Preserve the provider reference and verdict before the invoice line or
  // completion write. A native save or reservation sweep can occur between them.
  const { data: recorded, error: verdictError } = await supabase.from('session_billing_adjustments')
    .update({ reviewed_issued_invoice: {
      stripeInvoiceId: invoice.id, matchesApproval, ...(uncollectible && { collectionUncollectible: true }),
      ...(collectionHold && { collectionHeld: true, collectionHoldReason: collectionHold }),
    }, reviewed_draft_deletion_pending: false, reviewed_draft_hold_reason: null })
    .eq('id', adjustment.id).eq('status', 'processing').eq('attempt_count', adjustment.attempt_count)
    .select('id').maybeSingle();
  if (verdictError) throw verdictError;
  if (!recorded) throw new Error('The invoice review lost its processing claim.');
  if (!canReconcileLine) {
    throw new TerminalBillingReviewError('The previously issued invoice requires reconciliation. Review its saved provider reference.');
  }
  if (!confirmedLine) {
    throw new TerminalBillingReviewError('The issued Stripe invoice has no unambiguous approved line. Review its saved provider reference.');
  }

  const { line, itemId } = confirmedLine;
  const saved = await saveInvoiceToDatabase(supabase, reviewed.student, invoice,
    getAdelaideDateString(reviewed.price.session.startAt));
  await saveInvoiceItemsToDatabase(supabase, saved.id, [{
    stripe_invoice_item_id: itemId, sessions_students_id: adjustment.sessions_students_id,
    session_id: reviewed.price.session.id, student_id: reviewed.student, line_kind: 'session_charge',
    amount_cents: line.amount, description: line.description ?? 'Session charge', is_subsidy: false,
    billing_adjustment_id: adjustment.id,
  }]);
  if (matchesApproval && !uncollectible && !collectionHold) {
    // A native absence may have waived the booking before the issued line existed.
    await revalidateAdjustment(supabase, adjustment);
    await markSucceeded(supabase, adjustment.id);
  } else {
    const { error } = await supabase.from('session_billing_adjustments').update({
      status: 'failed',
      last_error: matchesApproval && collectionHold ? collectionHold : (matchesApproval && uncollectible
        ? 'The issued Stripe invoice is uncollectible. Reconcile the saved invoice.'
        : 'The issued Stripe invoice differs from the approved charge. Reconcile the saved invoice.'),
      completed_at: new Date().toISOString(),
    }).eq('id', adjustment.id).eq('status', 'processing');
    if (error) throw error;
  }
  try {
    await settleInvoiceReservation(supabase, invoice.id, false);
  } catch (error) {
    console.error('[billing-runner] The issued invoice receipt is saved. Its reservation still needs settlement:', error);
  }
  return matchesApproval && !uncollectible && !collectionHold;
}

export interface ProcessSessionBillingAdjustmentsOptions {
  supabase: SupabaseClient;
  stripe: Stripe;
  isStripeTestKey: boolean;
  isStripeLiveKey: boolean;
  resendApiKey?: string;
  limit?: number;
  adjustmentIds?: string[];
  onUncertainOutcome?: (diagnostic: OperationalMailDiagnostic) => void;
}

export interface ProcessSessionBillingAdjustmentsResult {
  claimed: number;
  succeeded: number;
  failed: number;
}

async function markSucceeded(supabase: SupabaseClient, adjustmentId: string, followUp: string | null = null) {
  const { error } = await supabase
    .from('session_billing_adjustments')
    .update({
      status: 'succeeded',
      completed_at: new Date().toISOString(),
      last_error: followUp,
    })
    .eq('id', adjustmentId)
    .eq('status', 'processing');
  if (error) throw error;
}

async function markSuperseded(
  supabase: SupabaseClient,
  adjustment: SessionBillingAdjustment,
) {
  const { error } = await supabase
    .from('session_billing_adjustments')
    .update({
      status: 'superseded',
      completed_at: new Date().toISOString(),
      last_error: 'Superseded after re-evaluating the current session obligation',
    })
    .eq('id', adjustment.id)
    .eq('status', 'processing')
    .eq('attempt_count', adjustment.attempt_count);
  if (error) throw error;
}

async function discardReviewedDraft(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
  draftId: string | null,
  holdReason: string | null = null,
) {
  const invoiceId = draftId ?? adjustment.reviewed_stripe_invoice_id;
  if (!invoiceId) throw new TerminalBillingReviewError('The reviewed draft deletion has no provider reference.');
  if (!adjustment.reviewed_draft_deletion_pending) {
    const { data, error } = await supabase.from('session_billing_adjustments')
      .update({
        reviewed_stripe_invoice_id: invoiceId,
        reviewed_draft_deletion_pending: true,
        reviewed_draft_hold_reason: holdReason,
      })
      .eq('id', adjustment.id).eq('status', 'processing').eq('attempt_count', adjustment.attempt_count)
      .select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('The reviewed draft lost its processing claim.');
  }
  if (draftId) await deleteOwnedSessionDraft(stripe, invoiceId, adjustment.id, adjustment.sessions_students_id);
  await settleInvoiceReservation(supabase, invoiceId, true);
  const { data, error } = await supabase.rpc('finish_reviewed_draft_deletion', {
    p_adjustment: adjustment.id, p_attempt: adjustment.attempt_count, p_stripe_invoice_id: invoiceId,
  });
  if (error) throw error;
  return data;
}

async function revalidateAdjustment(
  supabase: SupabaseClient,
  adjustment: SessionBillingAdjustment,
  dependsOn?: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc(
    'enqueue_session_billing_adjustment',
    {
      p_sessions_students_id: adjustment.sessions_students_id,
      p_created_by: null,
      p_reason_category: 'system_reconciliation',
      p_reason_note: 'Revalidated immediately before applying the financial adjustment',
      p_depends_on_adjustment_id: dependsOn ?? null,
    },
  );
  if (error) throw error;
  return data === adjustment.id;
}

async function readCreditSource(
  supabase: SupabaseClient,
  adjustment: SessionBillingAdjustment,
  reviewedCredit: ReviewedCredit | null,
) {
  if (!adjustment.source_invoice_item_id || !adjustment.amount_cents) {
    throw new Error(
      'Credit adjustment is missing its source invoice line or amount',
    );
  }

  const { data: invoiceItem, error: lineError } = await supabase
    .from('invoice_items')
    .select(
      'id, invoice_id, sessions_students_id, stripe_invoice_item_id, amount_cents, line_kind',
    )
    .eq('id', adjustment.source_invoice_item_id)
    .is('deleted_at', null)
    .single();
  if (lineError || !invoiceItem) {
    throw lineError ?? new Error('Source invoice line not found');
  }

  const { data: invoice, error: invoiceError } = await supabase
    .from('invoices')
    .select('id, student_id, stripe_invoice_id, status, currency')
    .eq('id', invoiceItem.invoice_id)
    .is('deleted_at', null)
    .single();
  if (invoiceError || !invoice) {
    throw invoiceError ?? new Error('Source invoice not found');
  }
  if (invoice.status !== 'open' && invoice.status !== 'paid') {
    const message = `Invoice ${invoice.id} cannot be credited while status is ${invoice.status}`;
    throw reviewedCredit ? new TerminalBillingReviewError(message) : new Error(message);
  }

  const { data: creditableInvoiceItems, error: creditableLinesError } = await supabase
    .from('invoice_items')
    .select('id, stripe_invoice_item_id, amount_cents, is_fee')
    .eq('invoice_id', invoice.id)
    .eq('sessions_students_id', invoiceItem.sessions_students_id)
    .is('deleted_at', null);
  if (creditableLinesError) throw creditableLinesError;
  const creditableLines = (creditableInvoiceItems ?? []).filter(
    (item) =>
      item.id === invoiceItem.id ||
      (invoiceItem.line_kind === 'session_charge' && item.is_fee),
  );

  if (reviewedCredit) {
    const expectedLines = new Map<string, { amount_cents: number; stripe_invoice_item_id: string }>([
      [reviewedCredit.sourceLine, { amount_cents: reviewedCredit.sourceLineCents, stripe_invoice_item_id: reviewedCredit.sourceStripeLineId }],
      ...reviewedCredit.feeLines.map((fee) => [fee.id, fee] as const),
    ]);
    if (invoice.id !== reviewedCredit.invoice || invoice.stripe_invoice_id !== reviewedCredit.stripeInvoiceId ||
      (reviewedCredit.invoiceStatus !== 'draft' && invoice.status !== reviewedCredit.invoiceStatus) ||
      invoiceItem.id !== reviewedCredit.sourceLine || adjustment.amount_cents !== reviewedCredit.amountCents ||
      invoice.currency?.toLowerCase() !== reviewedCredit.currency?.toLowerCase() ||
      adjustment.currency.toLowerCase() !== reviewedCredit.currency?.toLowerCase() ||
      creditableLines.length !== expectedLines.size ||
      creditableLines.some((line) => {
        const expected = expectedLines.get(line.id);
        return !expected?.stripe_invoice_item_id || expected.stripe_invoice_item_id !== line.stripe_invoice_item_id ||
          expected.amount_cents !== line.amount_cents;
      })) {
      throw new TerminalBillingReviewError('The reviewed invoice or credit amount changed after approval.');
    }
  }

  return { invoice, invoiceItem, creditableLines };
}

async function planCreditNote(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
  reviewedCredit: ReviewedCredit | null,
): Promise<StoredCreditNoteCommand> {
  const { invoice, invoiceItem, creditableLines } = await readCreditSource(supabase, adjustment, reviewedCredit);
  if (reviewedCredit) {
    const providerInvoice = await stripe.invoices.retrieve(invoice.stripe_invoice_id);
    if (providerInvoice.status !== invoice.status || providerInvoice.currency.toLowerCase() !== reviewedCredit.currency.toLowerCase()) {
      throw new TerminalBillingReviewError('The Stripe invoice status or currency changed after approval.');
    }
  }

  const stripeLineByInvoiceItemId = new Map<string, Stripe.InvoiceLineItem>();
  const unmatchedLineIds = new Set(creditableLines.map(({ stripe_invoice_item_id }) => stripe_invoice_item_id));
  let after: string | undefined;
  do {
    const page = await stripe.invoices.listLineItems(invoice.stripe_invoice_id, {
      limit: 100,
      starting_after: after,
    });
    for (const line of page.data) {
      // Manual invoices store the Stripe line id, while runner invoices store the invoice item id.
      const lineRecord = line as unknown as {
        invoice_item?: string | { id?: string } | null;
        parent?: {
          invoice_item_details?: { invoice_item?: string };
          subscription_item_details?: { invoice_item?: string };
        } | null;
      };
      const parent = lineRecord.parent;
      const legacyInvoiceItemId = typeof lineRecord.invoice_item === 'string'
        ? lineRecord.invoice_item
        : lineRecord.invoice_item?.id;
      const stripeInvoiceItemId = parent?.invoice_item_details?.invoice_item ??
        parent?.subscription_item_details?.invoice_item ??
        legacyInvoiceItemId;
      for (const id of [line.id, stripeInvoiceItemId]) {
        if (id && unmatchedLineIds.delete(id)) stripeLineByInvoiceItemId.set(id, line);
      }
    }
    if (unmatchedLineIds.size === 0 || !page.has_more) break;
    after = page.data.at(-1)?.id;
    if (!after) throw new Error('Stripe returned an empty invoice line page with more lines remaining.');
  } while (after);

  const commandLines = creditableLines.map((item) => {
    const providerLine = stripeLineByInvoiceItemId.get(item.stripe_invoice_item_id);
    if (reviewedCredit && (!providerLine || providerLine.amount !== item.amount_cents ||
      providerLine.currency.toLowerCase() !== reviewedCredit.currency.toLowerCase())) {
      throw new TerminalBillingReviewError('A reviewed Stripe charge or fee line changed after approval.');
    }
    return { id: providerLine?.id, amountCents: item.amount_cents };
  });
  if (commandLines.some((line) => !line.id)) {
    throw new Error('A source Stripe invoice line no longer exists');
  }

  const command = buildSessionCreditNoteCommand({
    adjustmentId: adjustment.id,
    idempotencyKey: adjustment.idempotency_key,
    stripeInvoiceId: invoice.stripe_invoice_id,
    stripeLines: commandLines as Array<{ id: string; amountCents: number }>,
    sourceInvoiceItemId: invoiceItem.id,
    sessionsStudentsId: adjustment.sessions_students_id,
    amountCents: adjustment.amount_cents!,
    invoiceStatus: invoice.status,
    reasonCategory: adjustment.reason_category,
    reasonNote: adjustment.reason_note,
    createdByStaffId: adjustment.created_by,
  });
  return { ...command, invoiceId: invoice.id, studentId: invoice.student_id, sourceInvoiceItemId: invoiceItem.id };
}

async function prepareCreditNote(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
  reviewedCredit: ReviewedCredit | null,
): Promise<{ command: StoredCreditNoteCommand; requestedAt: string }> {
  if (adjustment.stripe_credit_note_command && adjustment.stripe_credit_note_requested_at) {
    return { command: adjustment.stripe_credit_note_command, requestedAt: adjustment.stripe_credit_note_requested_at };
  }
  // Older attempts may already have reached Stripe with a different request.
  // Never reconstruct those parameters or silently allocate a replacement key.
  if (adjustment.stripe_credit_note_request_version !== 1) {
    throw new TerminalCreditNoteError('Credit retry has no original Stripe request; reconcile before retrying');
  }
  const planned = await planCreditNote(supabase, stripe, adjustment, reviewedCredit);
  const { data, error } = await supabase.from('session_billing_adjustments')
    .update({ stripe_credit_note_command: planned })
    .eq('id', adjustment.id)
    .eq('status', 'processing')
    .is('stripe_credit_note_command', null)
    .select('stripe_credit_note_command, stripe_credit_note_requested_at')
    .maybeSingle();
  if (error) throw error;
  if (data?.stripe_credit_note_command && data.stripe_credit_note_requested_at) {
    return { command: data.stripe_credit_note_command, requestedAt: data.stripe_credit_note_requested_at };
  }
  // Another worker may have saved first. Only its immutable request is safe.
  const { data: stored, error: readError } = await supabase.from('session_billing_adjustments')
    .select('stripe_credit_note_command, stripe_credit_note_requested_at, status')
    .eq('id', adjustment.id).single();
  if (readError) throw readError;
  if (stored?.status !== 'processing' || !stored.stripe_credit_note_command || !stored.stripe_credit_note_requested_at) {
    throw new Error('Credit adjustment lost its processing claim before its request was saved');
  }
  return { command: stored.stripe_credit_note_command, requestedAt: stored.stripe_credit_note_requested_at };
}

async function issueCreditNote(
  supabase: SupabaseClient,
  stripe: Stripe,
  adjustment: SessionBillingAdjustment,
  reviewedCredit: ReviewedCredit | null,
  notification?: {
    onUncertainOutcome?: (diagnostic: OperationalMailDiagnostic) => void;
    resendApiKey?: string;
    billingByStudent: Record<string, {
      invoice_email_to_student?: boolean;
      invoice_email_to_parents?: boolean;
    }>;
    parentEmailsByStudent: Record<string, string[]>;
    studentEmailById: Record<string, string | undefined>;
  },
) {
  const { command, requestedAt } = await prepareCreditNote(supabase, stripe, adjustment, reviewedCredit);
  let creditNote: Stripe.CreditNote | undefined;
  if (adjustment.stripe_credit_note_command) {
    // Recover a successful create even when its response, local write or email
    // failed. Stripe retains idempotency keys for only a limited time.
    for await (const existing of stripe.creditNotes.list({ invoice: command.params.invoice, limit: 100 })) {
      if (existing.metadata?.billing_adjustment_id === adjustment.id) {
        if (existing.status === 'void') throw new TerminalCreditNoteError('Original credit note was voided; reconcile before retrying');
        creditNote = existing;
        break;
      }
    }
    if (!creditNote && notification && Date.now() - Date.parse(requestedAt) >= 23 * 60 * 60 * 1000) {
      throw new TerminalCreditNoteError('Original credit request is outside the safe idempotency retry window; reconcile before retrying');
    }
  }
  if (!creditNote && !notification) return false;
  if (!creditNote && reviewedCredit) {
    // A saved command may never have reached Stripe. Check its amount and
    // allocation against the current evidence before replaying the same request.
    if (adjustment.stripe_credit_note_command) {
      const current = await planCreditNote(supabase, stripe, adjustment, reviewedCredit);
      const invoiceLines = (params: StoredCreditNoteCommand['params']) =>
        params.lines.map(({ invoice_line_item, amount }) => JSON.stringify([invoice_line_item, amount])).sort().join(',');
      if (current.params.invoice !== command.params.invoice ||
        current.params.credit_amount !== command.params.credit_amount ||
        invoiceLines(current.params) !== invoiceLines(command.params)) {
        throw new TerminalBillingReviewError('The reviewed Stripe invoice lines or credit allocation changed after approval.');
      }
    }
    const preview = await stripe.creditNotes.preview(command.params);
    const expectedType = command.params.credit_amount ? 'post_payment' : 'pre_payment';
    if (preview.type !== expectedType || preview.amount !== reviewedCredit.amountCents ||
      preview.currency.toLowerCase() !== reviewedCredit.currency.toLowerCase()) {
      throw new TerminalBillingReviewError('The Stripe credit amount or allocation changed after approval.');
    }
    await loadReviewedBillingDispatch(supabase, adjustment);
    const { invoice } = await readCreditSource(supabase, adjustment, reviewedCredit);
    if ((invoice.status === 'paid') !== Boolean(command.params.credit_amount)) {
      throw new TerminalBillingReviewError('The reviewed credit allocation changed after approval.');
    }
    const providerInvoice = await stripe.invoices.retrieve(invoice.stripe_invoice_id, { expand: ['charge'] });
    if (providerInvoice.id !== invoice.stripe_invoice_id || providerInvoice.status !== invoice.status ||
      providerInvoice.currency.toLowerCase() !== reviewedCredit.currency.toLowerCase()) {
      throw new TerminalBillingReviewError('The Stripe invoice status or currency changed after approval.');
    }
    await requireInvoiceWithoutOpenDispute(stripe, providerInvoice, 'The reviewed Stripe payment is disputed. Review Billing Adjustments.');
    // Recheck both the reviewed notification route and native obligation
    // after the Stripe invoice and dispute reads.
    await loadReviewedBillingDispatch(supabase, adjustment);
    if (!(await revalidateAdjustment(supabase, adjustment))) {
      throw new TerminalBillingReviewError('The reviewed credit is no longer the current Session obligation.');
    }
  }
  creditNote ??= await stripe.creditNotes.create(command.params, { idempotencyKey: command.idempotencyKey });
  const remainsOnAccount = (command.params.credit_amount ?? 0) > 0;

  const { error: creditError } = await supabase.from('credit_notes').upsert(
    {
      invoice_id: command.invoiceId,
      stripe_credit_note_id: creditNote.id,
      amount_cents: creditNote.amount,
      currency: creditNote.currency,
      reason: creditNote.reason,
      status: creditNote.status,
      metadata: {
        ...(creditNote.metadata ?? {}),
        ...(creditNote.memo ? { memo: creditNote.memo } : {}),
      },
      credit_amount_cents: command.params.credit_amount ?? null,
      source_invoice_item_id: command.sourceInvoiceItemId,
      billing_adjustment_id: adjustment.id,
    },
    { onConflict: 'stripe_credit_note_id' },
  );
  if (creditError) throw creditError;
  // If attendance became payable while the provider accepted the credit,
  // reconcile the current native obligation with the now-visible issued line.
  if (adjustment.admin_agent_billing_review) await revalidateAdjustment(supabase, adjustment, adjustment.id);

  if (notification) {
    const preferences = notification.billingByStudent[command.studentId];
    const recipients = [
      ...(preferences?.invoice_email_to_student ? [notification.studentEmailById[command.studentId]] : []),
      ...(preferences?.invoice_email_to_parents ? (notification.parentEmailsByStudent[command.studentId] ?? []) : []),
    ].filter((email): email is string => Boolean(email));
    const uniqueRecipients = [...new Set(recipients)];
    if (uniqueRecipients.length === 0) return true;
    if (!notification.resendApiKey && !operationalMailboxConfigured()) {
      if (reviewedCredit) {
        throw new IssuedCreditNotificationError('Credit was issued. Invoice notification transport is unavailable.');
      }
      return true;
    }
    const email = buildCreditNoteNotificationEmail({
      creditNoteNumber: creditNote.number ?? creditNote.id,
      amount: `${creditNote.currency.toUpperCase()} $${(creditNote.amount / 100).toFixed(2)}`,
      remainsOnAccount,
    });
    const failedRecipients: string[] = [];

    for (const recipient of uniqueRecipients) {
      if (reviewedCredit) {
        try {
          await loadReviewedBillingDispatch(supabase, adjustment);
        } catch {
          throw new IssuedCreditNotificationError(
            `Credit note ${creditNote.id} was created. Confirm the current recipients before notifying them.`,
          );
        }
      }
      try {
        await sendOperationalEdgeEmail({
          links: [{ type: "student", id: command.studentId }, { type: "invoice", id: command.invoiceId }],
          actorStaffId: adjustment.created_by ?? undefined,
          to: [recipient],
          email,
          idempotencyKey: `core-credit-note/${creditNote.id}/${recipient}`,
          onUncertainOutcome: notification.onUncertainOutcome,
        });
      } catch (emailError) {
        failedRecipients.push(recipient);
        console.error(
          `[billing-runner] Failed to send credit note ${creditNote.id} to ${recipient}:`,
          emailError,
        );
      }
    }

    if (failedRecipients.length > 0) {
      throw new IssuedCreditNotificationError(
        `Credit note ${creditNote.id} was created, but notification delivery failed for ${failedRecipients.length} recipient(s)`,
      );
    }
  }
  return true;
}

export async function processSessionBillingAdjustments(
  options: ProcessSessionBillingAdjustmentsOptions,
): Promise<ProcessSessionBillingAdjustmentsResult> {
  const { supabase, stripe } = options;
  const { data, error } = options.adjustmentIds
    ? await supabase.rpc('claim_session_billing_adjustments_by_ids', {
      p_adjustment_ids: options.adjustmentIds,
      p_limit: options.limit ?? 25,
    })
    : await supabase.rpc('claim_session_billing_adjustments', {
      p_limit: options.limit ?? 25,
    });
  if (error) throw error;

  const adjustments = (data ?? []) as SessionBillingAdjustment[];
  const result = { claimed: adjustments.length, succeeded: 0, failed: 0 };
  if (adjustments.length === 0) return result;

  // Opt in before any preload or Stripe lookup. Old workers never write this
  // marker, so a snapshot-free legacy attempt remains distinguishable from a
  // new worker that failed before it could persist/send its request.
  const unavailableAdjustments = new Set<string>();
  for (const adjustment of adjustments) {
    if (adjustment.kind !== 'credit_note' || adjustment.attempt_count !== 1 ||
      adjustment.stripe_credit_note_request_version != null) continue;
    try {
      const { data: optedIn, error: optInError } = await supabase.from('session_billing_adjustments')
        .update({ stripe_credit_note_request_version: 1 })
        .eq('id', adjustment.id).eq('status', 'processing').eq('attempt_count', 1)
        .is('stripe_credit_note_request_version', null)
        .select('stripe_credit_note_request_version').maybeSingle();
      if (optInError) throw optInError;
      if (optedIn?.stripe_credit_note_request_version !== 1) {
        throw new Error('Credit adjustment lost its first processing claim before protocol opt-in');
      }
      adjustment.stripe_credit_note_request_version = 1;
    } catch (optInError) {
      await recordAdjustmentFailure(supabase, adjustment, optInError);
      unavailableAdjustments.add(adjustment.id);
      result.failed += 1;
    }
  }
  if (unavailableAdjustments.size === adjustments.length) return result;

  const chargeAdjustments = adjustments.filter((item) => item.kind !== 'credit_note');
  const sessionStudentIds = chargeAdjustments.map((item) => item.sessions_students_id);
  const assignmentsById = new Map<string, AdjustmentSessionStudent>();
  const sessionsById = new Map<string, AdjustmentSession>();

  if (sessionStudentIds.length > 0) {
    const { data: assignments, error: assignmentsError } = await supabase
      .from('sessions_students')
      .select('id, session_id, student_id')
      .in('id', sessionStudentIds);
    if (assignmentsError) throw assignmentsError;
    for (
      const assignment of (assignments ?? []) as AdjustmentSessionStudent[]
    ) {
      assignmentsById.set(assignment.id, assignment);
    }

    const sessionIds = Array.from(
      new Set((assignments ?? []).map((item) => item.session_id)),
    );
    const { data: sessions, error: sessionsError } = await supabase
      .from('sessions')
      .select('id, start_at, end_at, subject_id, class_id, billing_type')
      .in('id', sessionIds);
    if (sessionsError) throw sessionsError;
    for (const session of (sessions ?? []) as AdjustmentSession[]) {
      sessionsById.set(session.id, session);
    }
  }

  const allSessions = Array.from(sessionsById.values());
  const classIds = Array.from(
    new Set(
      allSessions.map((item) => item.class_id).filter((id): id is string => Boolean(id)),
    ),
  );
  const classById = await loadClasses(supabase, classIds);
  const subjectIds = [...new Set(allSessions.map((item) =>
    item.subject_id ?? (item.class_id ? classById[item.class_id]?.subject_id : null)
  ).filter((id): id is string => Boolean(id)))];
  const pricingByBillingType = await loadBillingPricing(supabase);
  const { overridesBySubjectAndBilling, pricingOverrides } = await loadPricingOverrides(supabase, subjectIds);
  const subjectById = await loadSubjects(supabase, subjectIds);
  const normalizedSubjectById = Object.fromEntries(
    Object.entries(subjectById).map(([id, subject]) => [id, {
      name: subject.name ?? undefined,
      curriculum: subject.curriculum ?? undefined,
      year_level: subject.year_level ?? undefined,
    }]),
  );
  const billingByStudent = await loadBillingInfo(supabase);
  const { parentEmailsByStudent, studentEmailById } = await loadStudentEmails(
    supabase,
  );
  const subsidies = await loadSubsidies(supabase);

  for (const adjustment of adjustments) {
    if (unavailableAdjustments.has(adjustment.id)) continue;
    let reservedDraft: Stripe.Invoice | null = null;
    let deferredDraft: Stripe.Invoice | null = null;
    let deferredAttempt = adjustment.deferred_invoice_attempt ?? null;
    async function persistDeferredAttempt(attempt: DeferredInvoiceAttempt) {
      const { data, error } = await supabase.from('session_billing_adjustments')
        .update({ deferred_invoice_attempt: attempt }).eq('id', adjustment.id)
        .eq('status', 'processing').eq('attempt_count', adjustment.attempt_count)
        .select('id').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('The deferred invoice lost its processing claim.');
      deferredAttempt = attempt;
    }
    async function discardDeferredDraft() {
      if (deferredDraft && deferredAttempt) {
        const attempt = deferredAttempt;
        await persistDeferredAttempt({ ...attempt, deletingDraft: true });
        await deleteOwnedSessionDraft(stripe, deferredDraft.id, adjustment.id, adjustment.sessions_students_id);
        await settleInvoiceReservation(supabase, deferredDraft.id, true);
        await persistDeferredAttempt({ generation: attempt.generation + 1 });
      } else if (deferredAttempt?.request && !deferredAttempt.stripeInvoiceId) {
        // The provider listing did not find an invoice for this abandoned
        // request. Retain the key if the underlying obligation reopens.
        const { error } = await supabase.from('invoice_session_reservations').delete()
          .eq('operation_id', adjustment.id).is('stripe_invoice_id', null);
        if (error) throw error;
      }
    }
    try {
      if (deferredAttempt?.request && deferredAttempt.requestedAt && !deferredAttempt.stripeInvoiceId) {
        const { generation, request, requestedAt } = deferredAttempt;
        const key = deferredInvoiceAttemptKey(adjustment.id, generation);
        let foundId: string | undefined;
        for await (const invoice of stripe.invoices.list({ customer: request.customerId,
          created: { gte: Math.floor(requestedAt / 1000) - 60 }, limit: 100 })) {
          if (invoice.metadata?.session_billing_attempt !== key) continue;
          if (foundId) throw new DeferredInvoiceReviewError('More than one Stripe invoice matches the saved deferred attempt.');
          foundId = invoice.id;
        }
        if (foundId) {
          const { error } = await supabase.from('invoice_session_reservations')
            .update({ stripe_invoice_id: foundId }).eq('operation_id', adjustment.id)
            .eq('sessions_students_id', adjustment.sessions_students_id);
          if (error) throw error;
          await persistDeferredAttempt({ ...deferredAttempt, stripeInvoiceId: foundId });
        }
      }
      if (deferredAttempt?.stripeInvoiceId) {
        const attempt = deferredAttempt;
        try {
          const recovered = await recoverDeferredInvoice(supabase, stripe, attempt);
          if (!recovered.draft) {
            if (recovered.collectionNeedsReview) {
              throw new DeferredInvoiceReviewError('Review collection for the issued invoice ' + attempt.stripeInvoiceId);
            }
            await revalidateAdjustment(supabase, adjustment, adjustment.id);
            await markSucceeded(supabase, adjustment.id, recovered.followUp);
            result.succeeded += 1;
            continue;
          }
          if (attempt.deletingDraft) {
            await deleteOwnedSessionDraft(stripe, recovered.draft.id, adjustment.id, adjustment.sessions_students_id);
            await settleInvoiceReservation(supabase, recovered.draft.id, true);
            await persistDeferredAttempt({ generation: attempt.generation + 1 });
          } else {
            deferredDraft = recovered.draft;
          }
        } catch (error) {
          if (!attempt.deletingDraft || !(error instanceof Stripe.errors.StripeInvalidRequestError) ||
            error.code !== 'resource_missing') throw error;
          await settleInvoiceReservation(supabase, attempt.stripeInvoiceId!, true);
          await persistDeferredAttempt({ generation: attempt.generation + 1 });
        }
      }
      if (adjustment.admin_agent_billing_review && adjustment.kind === 'session_charge') {
        const reservedInvoice = await readReservedReviewedInvoice(supabase, stripe, adjustment);
        if (adjustment.reviewed_draft_deletion_pending && (!reservedInvoice || reservedInvoice.status === 'draft')) {
          if (await discardReviewedDraft(supabase, stripe, adjustment, reservedInvoice?.id ?? null) === 'failed') {
            result.failed += 1;
          }
          continue;
        }
        if (reservedInvoice?.status === 'draft' && !adjustment.reviewed_issued_invoice) {
          if (reviewedCreateReplayExpired(adjustment.reviewed_invoice_create_requested_at) && !reservedInvoice.lines.data.length) {
            throw new TerminalBillingReviewError(REVIEWED_CREATE_RECONCILIATION);
          }
          reservedDraft = reservedInvoice;
        } else if (reservedInvoice) {
          if (await completeReviewedAutomaticCharge(supabase, stripe, adjustment, reservedInvoice)) result.succeeded += 1;
          else result.failed += 1;
          continue;
        }

        const { data: invoiceLines, error: invoiceError } = await supabase.from('invoice_items')
          .select('id,invoices!inner(status,stripe_invoice_id)')
          .eq('billing_adjustment_id', adjustment.id)
          .eq('sessions_students_id', adjustment.sessions_students_id)
          .eq('line_kind', 'session_charge')
          .is('deleted_at', null)
          .is('invoices.deleted_at', null)
          .in('invoices.status', ['open', 'paid', 'uncollectible'])
          .limit(1);
        if (invoiceError) throw invoiceError;
        if (invoiceLines?.length) {
          const [line] = invoiceLines;
          const invoice = Array.isArray(line.invoices) ? line.invoices[0] : line.invoices;
          if (!invoice?.stripe_invoice_id) {
            throw new TerminalBillingReviewError('The saved invoice line has no provider reference. Review the existing invoice.');
          }
          const issued = await retrieveInvoiceWithLines(stripe, invoice.stripe_invoice_id, ['payment_intent']);
          if (await completeReviewedAutomaticCharge(supabase, stripe, adjustment, issued)) result.succeeded += 1;
          else result.failed += 1;
          continue;
        }
      }
      if (!(adjustment.kind === 'credit_note' && adjustment.stripe_credit_note_command) &&
        !(await revalidateAdjustment(supabase, adjustment))) {
        await discardDeferredDraft();
        if (reservedDraft) {
          if (await discardReviewedDraft(supabase, stripe, adjustment, reservedDraft.id) === 'failed') result.failed += 1;
        } else {
          if (adjustment.admin_agent_billing_review && adjustment.reviewed_invoice_create_requested_at) {
            // No provider reference is not evidence that the create failed.
            throw new TerminalBillingReviewError(REVIEWED_CREATE_RECONCILIATION);
          }
          await markSuperseded(supabase, adjustment);
        }
        continue;
      }

      let reviewed: ReviewedBillingDispatch | null;
      try {
        reviewed = await loadReviewedBillingDispatch(supabase, adjustment);
      } catch (reviewError) {
        if (reviewError instanceof TerminalBillingReviewError &&
          adjustment.kind === 'credit_note' && adjustment.stripe_credit_note_command &&
          adjustment.stripe_credit_note_requested_at &&
          await issueCreditNote(supabase, stripe, adjustment, null)) {
          await markSucceeded(supabase, adjustment.id, 'Credit processed. Review the changed invoice notification route.');
          result.succeeded += 1;
          continue;
        }
        throw reviewError;
      }
      if (reviewed && adjustment.kind === 'session_charge' && !reviewed.billing?.stripe_customer_id) {
        throw new TerminalBillingReviewError('The reviewed billing customer is unavailable.');
      }
      const routing = reviewed ? {
        billingByStudent: reviewed.billing ? { [reviewed.studentId]: reviewed.billing } : {},
        parentEmailsByStudent: { [reviewed.studentId]: reviewed.parentEmails },
        studentEmailById: { [reviewed.studentId]: reviewed.studentEmail ?? undefined },
      } : { billingByStudent, parentEmailsByStudent, studentEmailById };

      let successNote: string | undefined;
      if (adjustment.kind === 'credit_note') {
        try {
          await issueCreditNote(supabase, stripe, adjustment, reviewed?.credit ?? null, {
            resendApiKey: options.resendApiKey,
            onUncertainOutcome: options.onUncertainOutcome,
            ...routing,
          });
        } catch (error) {
          if (!reviewed || !(error instanceof IssuedCreditNotificationError)) throw error;
          successNote = 'Credit processed. Review the invoice notification.';
        }
      } else {
        const assignment = assignmentsById.get(adjustment.sessions_students_id);
        const session = reviewed?.session ?? (assignment ? sessionsById.get(assignment.session_id) : null);
        const rawSubject = session?.subject_id ? subjectById[session.subject_id] : null;
        const subject = rawSubject
          ? {
            long_name: rawSubject.name ?? undefined,
            short_name: rawSubject.name ?? undefined,
          }
          : null;
        if (!assignment || !session || !subject) {
          throw new Error('Charge adjustment session data is incomplete');
        }

        const creditDependencyHold = reviewed?.charge ? null
          : await getProviderCreditDependencyHold(supabase, stripe, adjustment);
        if (creditDependencyHold) {
          await discardDeferredDraft();
          throw new TerminalBillingReviewError(creditDependencyHold);
        }
        const invoiceResult = await processStudentInvoicing({
          ...options,
          studentId: assignment.student_id,
          studentSessions: [{
            session,
            subject,
            sessions_students_id: assignment.id,
            student_id: assignment.student_id,
          }],
          invoiceDate: getAdelaideDateString(session.start_at),
          targetDate: new Date(session.start_at),
          pricingByBillingType,
          overridesBySubjectAndBilling,
          pricingOverrides,
          subsidies,
          classById,
          subjectById: normalizedSubjectById,
          ...routing,
          reviewedAutomaticCharge: reviewed?.charge ? {
            proposalId: reviewed.proposalId,
            reservedDraft,
            async rememberCreation() {
              if (adjustment.reviewed_invoice_create_requested_at) return;
              const { data, error } = await supabase.from('session_billing_adjustments')
                .update({ reviewed_invoice_create_requested_at: new Date().toISOString() })
                .eq('id', adjustment.id).eq('status', 'processing').eq('attempt_count', adjustment.attempt_count)
                .is('reviewed_invoice_create_requested_at', null).select('id').maybeSingle();
              if (error) throw error;
              if (!data) throw new Error('The reviewed draft creation lost its processing claim.');
            },
            async rememberFinalization(invoiceId) {
              const claim = supabase.from('session_billing_adjustments')
                .update({ reviewed_stripe_invoice_id: invoiceId })
                .eq('id', adjustment.id).eq('status', 'processing').eq('attempt_count', adjustment.attempt_count);
              const sameInvoice = adjustment.reviewed_stripe_invoice_id
                ? claim.eq('reviewed_stripe_invoice_id', invoiceId)
                : claim.is('reviewed_stripe_invoice_id', null);
              const { data, error } = await sameInvoice.select('id').maybeSingle();
              if (error) throw error;
              if (!data) throw new Error('The invoice finalization lost its processing claim.');
            },
            getHoldReason: async () => {
              try {
                // Finalizing can consume a customer balance even while
                // automatic payment stays disabled.
                await verifyReviewedCreditPrerequisites(supabase, stripe, adjustment);
                return null;
              } catch (error) {
                if (error instanceof TerminalBillingReviewError) return error.message;
                throw error;
              }
            },
          } : undefined,
          billingAdjustment: {
            ...(adjustment.kind === 'restoration_charge'
              ? buildRestorationBillingContext({
                adjustmentId: adjustment.id,
                creditNoteId: adjustment.source_credit_note_id!,
                amountCents: adjustment.amount_cents!,
                currency: adjustment.currency,
              })
              : { id: adjustment.id, kind: 'session_charge' as const, ...(reviewed?.charge ?? {}) }),
            ...(!reviewed?.charge && (adjustment.depends_on_adjustment_id || adjustment.additional_dependency_id)
              ? {
                deferredInvoice: {
                  attempt: deferredAttempt, persist: persistDeferredAttempt, reservedDraft: deferredDraft,
                  async verifyCurrent() {
                    if (!(await revalidateAdjustment(supabase, adjustment))) {
                      // Keep the draft paused. The next claim reconciles it
                      // against the current obligation before deciding cleanup.
                      throw new Error('The replacement booking changed while its draft was prepared.');
                    }
                  },
                },
              }
              : {}),
            getCreditDependencyHold: () => getProviderCreditDependencyHold(supabase, stripe, adjustment),
          },
        });
        if (invoiceResult.reviewedAutomaticInvoiceId) {
          reservedDraft = null;
          const invoice = await retrieveInvoiceWithLines(stripe, invoiceResult.reviewedAutomaticInvoiceId, ['payment_intent']);
          if (await completeReviewedAutomaticCharge(supabase, stripe, adjustment, invoice)) result.succeeded += 1;
          else result.failed += 1;
          continue;
        }
        if (invoiceResult.collectionNeedsReview) {
          throw new DeferredInvoiceReviewError('Review collection for the issued invoice.');
        }
        if (invoiceResult.customerEmailUnavailable) {
          throw new TerminalBillingReviewError(invoiceResult.error ?? 'Review the existing customer in Student Billing.');
        }
        if (invoiceResult.reviewedChargeHeld) {
          reservedDraft = null;
          const hold = invoiceResult.error ?? 'Review the adjustment before retrying.';
          if (invoiceResult.reviewedDraftInvoiceId) {
            await discardReviewedDraft(supabase, stripe, adjustment, invoiceResult.reviewedDraftInvoiceId, hold);
            result.failed += 1;
            continue;
          }
          throw new TerminalBillingReviewError(hold);
        }
        if (invoiceResult.error || !invoiceResult.invoiceId) {
          throw new Error(
            invoiceResult.error ?? 'Charge adjustment created no invoice',
          );
        }
        if (reviewed?.charge || deferredAttempt) {
          await revalidateAdjustment(supabase, adjustment, deferredAttempt ? adjustment.id : undefined);
        }
        if (adjustment.admin_agent_billing_review && invoiceResult.notificationNeedsReview) {
          successNote = 'Charge processed. Review the invoice notification.';
        }
      }

      await markSucceeded(supabase, adjustment.id, successNote);
      result.succeeded += 1;
    } catch (processingError) {
      if (reservedDraft && processingError instanceof TerminalBillingReviewError) {
        try {
          await discardReviewedDraft(supabase, stripe, adjustment, reservedDraft.id, processingError.message);
          result.failed += 1;
          continue;
        } catch (cleanupError) {
          // An unresolved draft remains reserved for the next reconciliation attempt.
          await recordAdjustmentFailure(supabase, adjustment, cleanupError);
          result.failed += 1;
          continue;
        }
      }
      await recordAdjustmentFailure(supabase, adjustment, processingError);
      result.failed += 1;
    }
  }

  return result;
}

async function recordAdjustmentFailure(
  supabase: SupabaseClient,
  adjustment: SessionBillingAdjustment,
  processingError: unknown,
) {
  const message = processingError instanceof Error ? processingError.message : String(processingError);
  const terminal = processingError instanceof TerminalBillingReviewError || processingError instanceof DeferredInvoiceReviewError ||
    processingError instanceof DraftOwnershipReviewError ||
    (adjustment.kind === 'credit_note' && isTerminalCreditNoteFailure(processingError));
  const { error: failureError } = terminal
    ? await supabase.from('session_billing_adjustments').update({
      status: 'failed', last_error: message.slice(0, 4000), completed_at: new Date().toISOString(),
    }).eq('id', adjustment.id).eq('status', 'processing')
    : await supabase.rpc('fail_session_billing_adjustment', {
      p_adjustment_id: adjustment.id,
      p_error: message,
    });
  if (failureError) {
    console.error(
      '[billing-runner] Failed to record adjustment failure:',
      failureError,
    );
  }
  console.error(
    `[billing-runner] Session billing adjustment ${adjustment.id} failed:`,
    message,
  );
}

function isTerminalCreditNoteFailure(error: unknown): boolean {
  if (error instanceof TerminalCreditNoteError) return true;
  if (!(error instanceof Stripe.errors.StripeError)) return false;
  if (error.statusCode === 409 || error.statusCode === 429 || (error.statusCode ?? 0) >= 500 ||
    error.code === 'lock_timeout' || error.code === 'rate_limit' || error.code === 'idempotency_key_in_use') return false;
  return error instanceof Stripe.errors.StripeInvalidRequestError || error instanceof Stripe.errors.StripeIdempotencyError;
}

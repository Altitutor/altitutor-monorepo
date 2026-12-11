import { operationalMailboxConfigured } from '../../_shared/operational-mail.ts';
import { retrieveInvoiceWithLines } from '../../stripe-webhooks/shared/invoice-retrieval.ts';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';
import { formatSessionDate, getClassLongName } from './utils.ts';
import { calculateSessionPrice } from './pricing.ts';
import {
  createDraftChargeAutomaticallyInvoice,
  createDraftSendInvoiceInvoice,
  createStripeCustomer,
  createStripeInvoiceItems,
  deleteDraftInvoice,
  finalizeInvoice,
  hasAnyInvoiceItemForSessions,
  rollbackFailedSessionInvoicePersist,
  saveInvoiceItemsToDatabase,
  saveInvoiceToDatabase,
  updateInvoicePaymentError,
  updateInvoicePaymentStatus,
  voidInvoice,
} from './invoice-creation.ts';
import { resolveInvoiceEmailRecipients, sendInvoiceEmail } from './invoice-email.ts';
import { warnInvoiceWithoutRecipients } from './invoice-notification-warning.ts';
import { formatStripeErrorMessage, getStripeErrorDetails } from './stripe-errors.ts';

import { CustomerInvoiceEmailUnavailableError } from './customer-email.ts';

const LOG_PREFIX = '[billing-runner]';

export interface ProcessStudentResult {
  invoiceId: string | null;
  error: string | null;
  customerEmailUnavailable?: true;
  reviewedChargeHeld?: true;
  reviewedAutomaticInvoiceId?: string;
  notificationNeedsReview?: true;
}

interface StudentSessionInput {
  session: {
    id: string;
    start_at: string;
    subject_id?: string | null;
    class_id?: string | null;
    billing_type?: string | null;
    end_at: string;
  };
  subject: { long_name?: string; short_name?: string } | null;
  sessions_students_id: string;
  student_id: string;
}

export interface ProcessStudentDependencies {
  supabase: SupabaseClient;
  stripe: Stripe;
  studentId: string;
  studentSessions: StudentSessionInput[];
  invoiceDate: string;
  targetDate: Date;
  pricingByBillingType: Record<
    string,
    { hourly_rate_cents: number; currency: string }
  >;
  overridesBySubjectAndBilling: Record<
    string,
    Record<
      string,
      {
        hourly_rate_cents: number;
        currency: string;
        effective_from: string;
        effective_until?: string | null;
      }
    >
  >;
  pricingOverrides: Array<
    {
      subject_id: string;
      billing_type: string;
      hourly_rate_cents: number;
      currency: string;
      effective_from: string;
      effective_until?: string | null;
    }
  >;
  subsidies: Array<
    {
      student_id: string;
      subject_id: string;
      billing_type: string;
      price_cents: number;
      currency?: string | null;
      effective_from?: string | null;
      effective_until?: string | null;
    }
  >;
  classById: Record<string, { level?: string | number | null }>;
  subjectById: Record<
    string,
    { name?: string; curriculum?: string; year_level?: number }
  >;
  billingByStudent: Record<string, {
    student_id: string;
    stripe_customer_id: string | null;
    payment_methods: Array<
      { stripe_payment_method_id: string; card_country: string | null }
    >;
    auto_bill_enabled?: boolean;
    invoice_email_to_student?: boolean;
    invoice_email_to_parents?: boolean;
  }>;
  parentEmailsByStudent: Record<string, string[]>; // All parent emails per student
  studentEmailById: Record<string, string | undefined>;
  isStripeTestKey: boolean;
  isStripeLiveKey: boolean;
  resendApiKey?: string; // Optional Resend API key for sending invoice emails
  reviewedAutomaticCharge?: {
    reservedDraft: Stripe.Invoice | null;
    rememberFinalization: (invoiceId: string) => Promise<void>;
    getHoldReason: () => Promise<string | null>;
  };
  billingAdjustment?: {
    id: string;
    kind: 'session_charge' | 'restoration_charge';
    restoresCreditNoteId?: string;
    getCreditDependencyHold?: () => Promise<string | null>;
    deferredCreditAttempt?: number;
    amountCents?: number;
    currency?: string;
  };
}

/**
 * Process invoicing for a single student
 * Returns invoice ID if successful, or error message if failed
 */
export async function processStudentInvoicing(
  deps: ProcessStudentDependencies,
): Promise<ProcessStudentResult> {
  const {
    supabase,
    stripe,
    studentId,
    studentSessions,
    invoiceDate,
    targetDate,
    pricingByBillingType,
    overridesBySubjectAndBilling,
    pricingOverrides,
    subsidies,
    classById,
    subjectById,
    billingByStudent,
    parentEmailsByStudent,
    studentEmailById,
    isStripeTestKey,
    isStripeLiveKey,
    resendApiKey,
    reviewedAutomaticCharge,
    billingAdjustment,
  } = deps;

  let reservationId: string | undefined;
  let reservedStripeInvoiceId: string | undefined;
  let reservationCanRelease = false;
  let reviewedInvoiceReady = false;
  let reservedSessionCount = 0;

  async function recordStripeInvoice(invoiceId: string) {
    reservedStripeInvoiceId = invoiceId;
    if (!reservationId) return;
    const { data, error } = await supabase.from('invoice_session_reservations')
      .update({ stripe_invoice_id: invoiceId }).eq('operation_id', reservationId)
      .select('sessions_students_id');
    if (error) throw error;
    if (data.length !== reservedSessionCount) throw new Error('Invoice lost its Student Session reservation');
  }

  async function checkDraftFinalization(
    invoiceId: string,
    getHoldReason: (() => Promise<string | null>) | undefined,
    preserveDraftOnTransientError = false,
  ) {
    let hold: string | null;
    try {
      hold = await getHoldReason?.() ?? null;
    } catch (error) {
      if (!preserveDraftOnTransientError) {
        // Stripe deletes draft invoices only. Keep the reservation if deletion
        // cannot be confirmed or the invoice has already left draft status.
        await deleteDraftInvoice(stripe, invoiceId);
        reservationCanRelease = true;
      }
      throw error;
    }
    if (hold) {
      await deleteDraftInvoice(stripe, invoiceId);
      reservationCanRelease = true;
    }
    return hold;
  }

  try {
    let billing = billingByStudent[studentId];
    const defaultPM = billing?.payment_methods?.[0];

    // Calculate pricing for each session and build invoice items
    interface InvoiceItemRow {
      sessions_students_id: string;
      session_id: string;
      student_id: string;
      amount_cents: number;
      description: string;
      is_subsidy: boolean;
      currency: string;
      is_fee?: boolean;
      line_kind?: 'session_charge' | 'restoration_charge';
      restores_credit_note_id?: string;
      billing_adjustment_id?: string;
    }
    const invoiceItems: InvoiceItemRow[] = [];
    let invoiceCurrency: string | null = null; // Track currency for validation
    const errors: string[] = [];

    for (const item of studentSessions) {
      const { session, subject, sessions_students_id, student_id } = item;

      // Calculate price from hourly rate and duration
      const priceResult = billingAdjustment?.kind === 'restoration_charge' || billingAdjustment?.amountCents !== undefined
        ? {
          amount_cents: billingAdjustment.amountCents ?? 0,
          currency: billingAdjustment.currency ?? 'AUD',
        }
        : calculateSessionPrice(
          session,
          student_id,
          targetDate,
          pricingByBillingType,
          overridesBySubjectAndBilling,
          pricingOverrides,
          subsidies,
        );
      const netCents = priceResult.amount_cents;
      const sessionCurrency = priceResult.currency;

      // Validate currency consistency
      if (invoiceCurrency === null) {
        invoiceCurrency = sessionCurrency;
      } else if (invoiceCurrency !== sessionCurrency) {
        errors.push(
          `Student ${studentId}: Mixed currencies detected (${invoiceCurrency} vs ${sessionCurrency}). All sessions must use the same currency.`,
        );
        continue;
      }

      // Include zero-amount sessions (e.g., $0 subsidies) - Stripe will automatically mark $0 invoices as paid
      // This ensures proper audit trail and reconciliation even when session price is $0

      // Add session charge (even if amount is 0)
      const classLongName = getClassLongName(session, classById, subjectById);
      const sessionDate = formatSessionDate(session.start_at);
      invoiceItems.push({
        sessions_students_id,
        session_id: session.id,
        student_id,
        amount_cents: netCents,
        description: `${classLongName} - ${sessionDate}`,
        is_subsidy: false,
        currency: sessionCurrency,
        line_kind: billingAdjustment?.kind ?? 'session_charge',
        restores_credit_note_id: billingAdjustment?.restoresCreditNoteId,
        billing_adjustment_id: billingAdjustment?.id,
      });
    }

    // Safety check: Skip if no items to invoice
    // This should rarely happen now that we include $0 sessions, but could occur if all sessions
    // had currency mismatches or other validation errors
    if (invoiceItems.length === 0) {
      console.log(
        `${LOG_PREFIX} No invoice items for student ${studentId} on ${invoiceDate}, skipping`,
      );
      return {
        invoiceId: null,
        error: `No invoice items generated. All sessions may have been skipped due to validation errors.${
          errors.length > 0 ? ' Errors: ' + errors.join('; ') : ''
        }`,
      };
    }

    // Validate currency consistency
    if (!invoiceCurrency) {
      return {
        invoiceId: null,
        error: `Student ${studentId}: No currency determined for invoice items`,
      };
    }

    // Ensure all items have the same currency
    const mismatchedCurrency = invoiceItems.find((item: InvoiceItemRow) => item.currency !== invoiceCurrency);
    if (mismatchedCurrency) {
      return {
        invoiceId: null,
        error:
          `Student ${studentId}: Currency mismatch detected. Expected ${invoiceCurrency}, found ${mismatchedCurrency.currency}`,
      };
    }

    // Return currency errors if any
    if (errors.length > 0) {
      return { invoiceId: null, error: errors.join('; ') };
    }

    // Handle missing billing account - auto-create if missing
    if (!billing?.stripe_customer_id) {
      if (billingAdjustment?.kind === 'session_charge' && billingAdjustment.amountCents !== undefined) {
        return { invoiceId: null, error: 'The reviewed billing customer is unavailable.' };
      }
      try {
        const parentEmails = parentEmailsByStudent[studentId] || [];
        const studentEmail = studentEmailById[studentId] || parentEmails[0];
        const { data: studentData } = await supabase
          .from('students')
          .select('first_name, last_name, email')
          .eq('id', studentId)
          .single();

        // Create Stripe customer
        const stripeCustomer = await createStripeCustomer(
          stripe,
          studentId,
          studentEmail || studentData?.email || undefined,
          studentData ? `${studentData.first_name} ${studentData.last_name}`.trim() : undefined,
        );

        // Create or update billing account in database
        const { data: billingData, error: billingErr } = await supabase
          .from('students_billing')
          .upsert(
            {
              student_id: studentId,
              stripe_customer_id: stripeCustomer.id,
            },
            {
              onConflict: 'student_id',
            },
          )
          .select('student_id, stripe_customer_id')
          .single();

        if (billingErr) throw billingErr;

        // Update billing map (mutable reference)
        billingByStudent[studentId] = {
          student_id: studentId,
          stripe_customer_id: stripeCustomer.id,
          payment_methods: [],
        };
        billing = billingByStudent[studentId];

        console.log(
          `${LOG_PREFIX} Auto-created billing account for student ${studentId} with Stripe customer ${stripeCustomer.id}`,
        );
      } catch (createErr: unknown) {
        getStripeErrorDetails(createErr);
        console.error(
          `${LOG_PREFIX} Failed to auto-create billing account for student ${studentId}:`,
          formatStripeErrorMessage(createErr, 'create billing account', {
            studentId,
          }),
        );
        const msg = createErr instanceof Error ? createErr.message : String(createErr);
        return {
          invoiceId: null,
          error: `Student ${studentId}: Failed to create billing account - ${msg}`,
        };
      }
    }

    const timestamp = Date.now();

    // Get billing preferences (defaults match migration defaults)
    const autoBillEnabled = billing?.auto_bill_enabled ?? true;
    const invoiceEmailToStudent = billing?.invoice_email_to_student ?? true;
    const invoiceEmailToParents = billing?.invoice_email_to_parents ?? true;

    // Handle invoice creation based on billing preferences and payment method availability
    // Auto-bill if: preferences allow it AND payment method exists
    const shouldAutoBill = autoBillEnabled &&
      defaultPM?.stripe_payment_method_id;

    // Collect the set of sessions_students_id values included in this invoice.
    const sessionsStudentsIds = Array.from(
      new Set(
        studentSessions
          .map((s) => s.sessions_students_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const hasPriorInvoiceLines = sessionsStudentsIds.length > 0 &&
      (await hasAnyInvoiceItemForSessions(supabase, sessionsStudentsIds));
    // A deferred credit check can discard an unfinalized draft. Stripe's
    // idempotent create would otherwise return that deleted draft on retry.
    const stripeInvoiceCreateNonce = billingAdjustment?.deferredCreditAttempt !== undefined
      ? billingAdjustment.id + ':attempt:' + billingAdjustment.deferredCreditAttempt
      : billingAdjustment?.id ?? (hasPriorInvoiceLines ? `${timestamp}_${crypto.randomUUID()}` : undefined);

    if (sessionsStudentsIds.length > 0) {
      // Reviewed automatic charges recover the reservation of this exact adjustment.
      const operationId = shouldAutoBill && reviewedAutomaticCharge && billingAdjustment
        ? billingAdjustment.id : crypto.randomUUID();
      const { data: reserved, error } = await supabase.rpc('reserve_invoice_sessions', {
        p_operation_id: operationId,
        p_student_id: studentId,
        p_sessions: sessionsStudentsIds,
        p_origin: 'session_runner',
        p_adjustment_id: billingAdjustment?.id ?? null,
      });
      if (error) throw error;
      if (!reserved) return { invoiceId: null, error: 'Student Session is already invoiced or reserved' };
      reservationId = operationId;
      reservedSessionCount = sessionsStudentsIds.length;
    }

    if (!shouldAutoBill) {
      const reviewedCharge = billingAdjustment?.kind === 'session_charge' && billingAdjustment.amountCents !== undefined;
      // Create invoice with send_invoice collection method (no auto-charge)
      try {
        // Create draft invoice (no pending items sweep)
        const draftInvoice = await createDraftSendInvoiceInvoice(
          stripe,
          billing.stripe_customer_id!,
          invoiceDate,
          studentId,
          isStripeTestKey,
          isStripeLiveKey,
          timestamp,
          sessionsStudentsIds,
          stripeInvoiceCreateNonce,
          // Reviewed Agent charges use the existing customer identity as saved.
          reviewedCharge ? undefined : studentEmailById[studentId] || parentEmailsByStudent[studentId]?.[0],
        );

        await recordStripeInvoice(draftInvoice.id);

        let stripeInvoiceItems: Array<
          InvoiceItemRow & { stripe_invoice_item_id: string }
        > = [];
        try {
          const result = await createStripeInvoiceItems(
            stripe,
            billing.stripe_customer_id!,
            invoiceItems,
            invoiceCurrency,
            studentId,
            invoiceDate,
            timestamp,
            draftInvoice.id,
            stripeInvoiceCreateNonce,
          );
          stripeInvoiceItems = result.stripeInvoiceItems as Array<
            InvoiceItemRow & { stripe_invoice_item_id: string }
          >;
        } catch (itemErr: unknown) {
          console.error(
            `${LOG_PREFIX} Failed to create invoice items for student ${studentId}, deleting draft invoice:`,
            formatStripeErrorMessage(itemErr, 'create invoice items', {
              studentId,
            }),
          );
          try {
            await deleteDraftInvoice(stripe, draftInvoice.id);
          } catch (delErr) {
            console.error(
              `${LOG_PREFIX} Failed to delete draft invoice ${draftInvoice.id}:`,
              formatStripeErrorMessage(delErr, 'delete draft invoice', {
                studentId,
              }),
            );
          }
          throw itemErr;
        }

        const dependencyHold = await checkDraftFinalization(draftInvoice.id, billingAdjustment?.getCreditDependencyHold);
        if (dependencyHold) return { invoiceId: null, error: dependencyHold, reviewedChargeHeld: true };

        let finalizedInvoice: Stripe.Invoice;
        try {
          finalizedInvoice = await finalizeInvoice(stripe, draftInvoice.id);
        } catch (finalizeErr: unknown) {
          console.error(
            `${LOG_PREFIX} Failed to finalize invoice for student ${studentId}, deleting draft:`,
            formatStripeErrorMessage(finalizeErr, 'finalize invoice', {
              studentId,
            }),
          );
          try {
            await deleteDraftInvoice(stripe, draftInvoice.id);
          } catch (delErr) {
            console.error(
              `${LOG_PREFIX} Failed to delete draft invoice ${draftInvoice.id}:`,
              formatStripeErrorMessage(delErr, 'delete draft invoice', {
                studentId,
              }),
            );
          }
          throw finalizeErr;
        }

        // Save invoice to database
        const dbInvoice = await saveInvoiceToDatabase(
          supabase,
          studentId,
          finalizedInvoice,
          invoiceDate,
        );

        if (!dbInvoice) {
          // Failed to save - void invoice
          console.error(
            `${LOG_PREFIX} Failed to save invoice for student ${studentId}, voiding Stripe invoice ${finalizedInvoice.id}`,
          );
          try {
            await voidInvoice(stripe, finalizedInvoice.id);
            console.log(
              `${LOG_PREFIX} Successfully voided invoice ${finalizedInvoice.id} during rollback`,
            );
          } catch (voidErr) {
            getStripeErrorDetails(voidErr);
            console.error(
              `${LOG_PREFIX} Failed to void invoice ${finalizedInvoice.id} during rollback:`,
              formatStripeErrorMessage(voidErr, 'void invoice', {
                studentId,
                invoiceId: finalizedInvoice.id,
              }),
            );
          }
          throw new Error('Failed to save invoice to database');
        }

        // Save invoice items before email / success — on failure, void Stripe + soft-delete DB invoice
        try {
          await saveInvoiceItemsToDatabase(
            supabase,
            dbInvoice.id,
            stripeInvoiceItems,
          );
          reservationCanRelease = true;
        } catch (itemsErr: unknown) {
          console.error(
            `${LOG_PREFIX} Failed to save invoice items for invoice ${dbInvoice.id}:`,
            formatStripeErrorMessage(itemsErr, 'save invoice items', {
              studentId,
              invoiceId: dbInvoice.id,
            }),
          );
          try {
            await rollbackFailedSessionInvoicePersist(
              stripe,
              supabase,
              finalizedInvoice.id,
              dbInvoice.id,
              { studentId },
            );
          } catch (rollbackErr: unknown) {
            console.error(
              `${LOG_PREFIX} Rollback after item persist failure failed for student ${studentId}:`,
              formatStripeErrorMessage(
                rollbackErr,
                'rollback failed invoice persist',
                { studentId },
              ),
            );
          }
          throw itemsErr;
        }

        // Send invoice email based on billing preferences
        const studentEmail = studentEmailById[studentId];
        const parentEmails = parentEmailsByStudent[studentId] || [];
        const recipients = resolveInvoiceEmailRecipients(invoiceEmailToStudent, invoiceEmailToParents, studentEmail, parentEmails);
        let notificationNeedsReview = invoiceEmailToStudent || invoiceEmailToParents;
        if (notificationNeedsReview && recipients.length === 0) {
          await warnInvoiceWithoutRecipients(supabase, dbInvoice.id);
        }
        if (resendApiKey || operationalMailboxConfigured()) {
          try {
            const emailResult = await sendInvoiceEmail(
              stripe,
              finalizedInvoice.id,
              studentId,
              invoiceEmailToStudent,
              invoiceEmailToParents,
              studentEmail,
              parentEmails,
              dbInvoice.id,
            );

            if (recipients.length > 0) notificationNeedsReview = emailResult.sent.length !== recipients.length;
            if (emailResult.sent.length > 0) {
              console.log(
                `${LOG_PREFIX} Sent invoice ${finalizedInvoice.id} emails to: ${emailResult.sent.join(', ')}`,
              );
            }
            if (emailResult.failed.length > 0) {
              console.warn(
                `${LOG_PREFIX} Failed to send invoice ${finalizedInvoice.id} emails to: ${
                  emailResult.failed.join(', ')
                }`,
              );
            }
          } catch (emailErr: unknown) {
            // Don't fail invoice creation if email fails - log and continue
            console.error(
              `${LOG_PREFIX} Failed to send invoice email for ${finalizedInvoice.id}:`,
              formatStripeErrorMessage(emailErr, 'send invoice email', {
                studentId,
                invoiceId: finalizedInvoice.id,
              }),
            );
          }
        } else {
          console.warn(
            `${LOG_PREFIX} RESEND_API_KEY not configured, skipping invoice email for ${finalizedInvoice.id}`,
          );
        }

        return {
          invoiceId: dbInvoice.id,
          error: null,
          ...(notificationNeedsReview && { notificationNeedsReview: true as const }),
        };
      } catch (e: unknown) {
        getStripeErrorDetails(e);
        console.error(
          `${LOG_PREFIX} Failed to create invoice for student ${studentId}:`,
          formatStripeErrorMessage(e, 'create invoice (send_invoice)', {
            studentId,
          }),
        );
        if (reviewedCharge && e instanceof CustomerInvoiceEmailUnavailableError) {
          return { invoiceId: null, error: 'The reviewed Stripe customer has no usable invoice email. Review Student Billing.', customerEmailUnavailable: true };
        }
        return {
          invoiceId: null,
          error: formatStripeErrorMessage(e, 'create invoice', { studentId }),
        };
      }
    } else {
      // Create invoice with automatic collection
      try {
        // Create draft invoice (no pending items sweep)
        const draftInvoice = reviewedAutomaticCharge?.reservedDraft ?? await createDraftChargeAutomaticallyInvoice(
          stripe,
          billing.stripe_customer_id!,
          defaultPM.stripe_payment_method_id,
          invoiceDate,
          studentId,
          isStripeTestKey,
          isStripeLiveKey,
          timestamp,
          sessionsStudentsIds,
          stripeInvoiceCreateNonce,
        );

        await recordStripeInvoice(draftInvoice.id);

        let stripeInvoiceItems: Array<
          InvoiceItemRow & { stripe_invoice_item_id: string }
        > = [];
        try {
          if (!reviewedAutomaticCharge?.reservedDraft?.lines.data.length) {
            const result = await createStripeInvoiceItems(
              stripe,
              billing.stripe_customer_id!,
              invoiceItems,
              invoiceCurrency,
              studentId,
              invoiceDate,
              timestamp,
              draftInvoice.id,
              stripeInvoiceCreateNonce,
            );
            stripeInvoiceItems = result.stripeInvoiceItems as Array<
              InvoiceItemRow & { stripe_invoice_item_id: string }
            >;
          }
        } catch (itemErr: unknown) {
          if (reviewedAutomaticCharge) throw itemErr;
          console.error(
            `${LOG_PREFIX} Failed to create invoice items for student ${studentId}, deleting draft invoice:`,
            formatStripeErrorMessage(itemErr, 'create invoice items', {
              studentId,
            }),
          );
          try {
            await deleteDraftInvoice(stripe, draftInvoice.id);
          } catch (delErr) {
            console.error(
              `${LOG_PREFIX} Failed to delete draft invoice ${draftInvoice.id}:`,
              formatStripeErrorMessage(delErr, 'delete draft invoice', {
                studentId,
              }),
            );
          }
          throw itemErr;
        }

        // Stripe keeps the draft paused while items are created. Recheck the
        // reviewed payment and pricing facts before enabling collection.
        if (reviewedAutomaticCharge) {
          const current = await retrieveInvoiceWithLines(stripe, draftInvoice.id);
          if (current.status !== 'draft') throw new Error('The reserved invoice left draft status and requires recovery.');
          const [expected] = invoiceItems;
          const [line] = current.lines.data;
          const providerCustomer = typeof current.customer === 'string' ? current.customer : current.customer?.id;
          const providerCard = typeof current.default_payment_method === 'string'
            ? current.default_payment_method : current.default_payment_method?.id;
          const providerItemId = typeof line?.invoice_item === 'string' ? line.invoice_item : line?.invoice_item?.id;
          const providerMatches = providerCustomer === billing.stripe_customer_id &&
            providerCard === defaultPM.stripe_payment_method_id &&
            current.collection_method === 'charge_automatically' && current.auto_advance === false &&
            current.currency.toUpperCase() === invoiceCurrency.toUpperCase() &&
            current.total === expected.amount_cents && current.lines.data.length === 1 && Boolean(providerItemId) &&
            line.amount === expected.amount_cents && line.currency.toUpperCase() === invoiceCurrency.toUpperCase() &&
            line.metadata?.billing_adjustment_id === expected.billing_adjustment_id &&
            line.metadata?.sessions_students_id === expected.sessions_students_id &&
            line.metadata?.session_id === expected.session_id && line.metadata?.student_id === studentId;
          if (!providerMatches || !providerItemId) {
            await deleteDraftInvoice(stripe, draftInvoice.id);
            reservationCanRelease = true;
            return {
              invoiceId: null,
              error: 'The reserved Stripe draft changed after approval. Review the adjustment before retrying.',
              reviewedChargeHeld: true,
            };
          }
          stripeInvoiceItems = [{ ...expected, stripe_invoice_item_id: providerItemId }];
          await reviewedAutomaticCharge.rememberFinalization(draftInvoice.id);
        }

        // Persist the paused invoice before the final check. Reviewed routes and
        // credit prerequisites are checked together before enabling collection.
        const collectionHold = await checkDraftFinalization(draftInvoice.id,
          reviewedAutomaticCharge?.getHoldReason ?? billingAdjustment?.getCreditDependencyHold,
          Boolean(reviewedAutomaticCharge));
        if (collectionHold) return { invoiceId: null, error: collectionHold, reviewedChargeHeld: true };

        let finalizedInvoice: Stripe.Invoice;
        try {
          finalizedInvoice = await finalizeInvoice(stripe, draftInvoice.id, {
            autoAdvance: !reviewedAutomaticCharge,
          });
        } catch (finalizeErr: unknown) {
          if (reviewedAutomaticCharge) throw finalizeErr;
          console.error(
            `${LOG_PREFIX} Failed to finalize invoice for student ${studentId}, deleting draft:`,
            formatStripeErrorMessage(finalizeErr, 'finalize invoice', {
              studentId,
            }),
          );
          try {
            await deleteDraftInvoice(stripe, draftInvoice.id);
          } catch (delErr) {
            console.error(
              `${LOG_PREFIX} Failed to delete draft invoice ${draftInvoice.id}:`,
              formatStripeErrorMessage(delErr, 'delete draft invoice', {
                studentId,
              }),
            );
          }
          throw finalizeErr;
        }

        if (reviewedAutomaticCharge) {
          // The adjustment worker checks the issued provider facts and records
          // the exact invoice before releasing the reviewed reservation.
          reviewedInvoiceReady = true;
          return { invoiceId: null, error: null, reviewedAutomaticInvoiceId: finalizedInvoice.id };
        }

        // Save invoice to database FIRST (before payment)
        const dbInvoice = await saveInvoiceToDatabase(
          supabase,
          studentId,
          finalizedInvoice,
          invoiceDate,
        );

        if (!dbInvoice) {
          // Failed to save - void invoice
          console.error(
            `${LOG_PREFIX} Failed to save invoice for student ${studentId}, voiding Stripe invoice ${finalizedInvoice.id}`,
          );
          try {
            await voidInvoice(stripe, finalizedInvoice.id);
            console.log(
              `${LOG_PREFIX} Successfully voided invoice ${finalizedInvoice.id} during rollback`,
            );
          } catch (voidErr) {
            getStripeErrorDetails(voidErr);
            console.error(
              `${LOG_PREFIX} Failed to void invoice ${finalizedInvoice.id} during rollback:`,
              formatStripeErrorMessage(voidErr, 'void invoice', {
                studentId,
                invoiceId: finalizedInvoice.id,
              }),
            );
            return {
              invoiceId: null,
              error: formatStripeErrorMessage(
                voidErr,
                'save invoice and void invoice',
                { studentId, invoiceId: finalizedInvoice.id },
              ) + ' Manual reconciliation required.',
            };
          }
          throw new Error('Failed to save invoice to database');
        }

        try {
          await saveInvoiceItemsToDatabase(
            supabase,
            dbInvoice.id,
            stripeInvoiceItems,
          );
          reservationCanRelease = true;
        } catch (itemsErr: unknown) {
          console.error(
            `${LOG_PREFIX} Failed to save invoice items for invoice ${dbInvoice.id}:`,
            formatStripeErrorMessage(itemsErr, 'save invoice items', {
              studentId,
              invoiceId: dbInvoice.id,
            }),
          );
          try {
            await rollbackFailedSessionInvoicePersist(
              stripe,
              supabase,
              finalizedInvoice.id,
              dbInvoice.id,
              { studentId },
            );
          } catch (rollbackErr: unknown) {
            console.error(
              `${LOG_PREFIX} Rollback after item persist failure failed for student ${studentId}:`,
              formatStripeErrorMessage(
                rollbackErr,
                'rollback failed invoice persist',
                { studentId },
              ),
            );
          }
          throw itemsErr;
        }

        // For automatic collection, rely on Stripe's billing + webhooks to handle payment status
        return { invoiceId: dbInvoice.id, error: null };
      } catch (e: unknown) {
        console.error(
          `${LOG_PREFIX} Failed to create invoice for student ${studentId}:`,
          formatStripeErrorMessage(e, 'create invoice (charge_automatically)', {
            studentId,
          }),
        );
        return {
          invoiceId: null,
          error: formatStripeErrorMessage(e, 'create invoice', { studentId }),
        };
      }
    }
  } catch (e: unknown) {
    console.error(
      `${LOG_PREFIX} Error processing student ${studentId}:`,
      formatStripeErrorMessage(e, 'process student invoicing', { studentId }),
    );
    return {
      invoiceId: null,
      error: formatStripeErrorMessage(e, 'process student invoicing', {
        studentId,
      }),
    };
  } finally {
    if (reservationId && !reviewedInvoiceReady) {
      try {
        // Both Stripe draft creation paths have automatic advancement disabled.
        // A failed creation that never returned an ID cannot be collected by this worker.
        let canRelease = reservationCanRelease || !reservedStripeInvoiceId;
        if (!canRelease && reservedStripeInvoiceId) {
          try {
            const providerInvoice = await stripe.invoices.retrieve(reservedStripeInvoiceId);
            canRelease = providerInvoice.status === 'void';
          } catch (error) {
            canRelease = error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing';
            if (!canRelease) throw error;
          }
        }
        if (canRelease) {
          const { error } = await supabase.from('invoice_session_reservations').delete().eq('operation_id', reservationId);
          if (error) throw error;
        } else {
          console.error(`${LOG_PREFIX} Invoice reservation requires reconciliation`, {
            reservationId,
            stripeInvoiceId: reservedStripeInvoiceId,
          });
        }
      } catch (error) {
        console.error(`${LOG_PREFIX} Failed to settle invoice reservation`, { reservationId, error });
      }
    }
  }
}

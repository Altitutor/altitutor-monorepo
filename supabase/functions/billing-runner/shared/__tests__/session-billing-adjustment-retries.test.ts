import { describe, it } from 'jsr:@std/testing/bdd';
import { expect } from 'jsr:@std/expect';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';
import { processSessionBillingAdjustments } from '../session-billing-adjustments.ts';

function retryFixture() {
  const adjustment: Record<string, unknown> = {
    id: 'adjustment-1',
    reviewed_stripe_invoice_id: null,
    sessions_students_id: 'ss-1',
    kind: 'credit_note',
    source_invoice_item_id: 'line-1',
    source_credit_note_id: null,
    amount_cents: 9000,
    currency: 'AUD',
    reason_category: 'approved_absence',
    reason_note: 'Sick',
    created_by: null,
    idempotency_key: 'durable-key',
    status: 'pending',
    attempt_count: 0,
    stripe_credit_note_request_version: null,
    stripe_credit_note_command: null,
    stripe_credit_note_requested_at: null,
    reviewed_invoice_create_requested_at: null,
  };
  const invoice = {
    id: 'invoice-1',
    student_id: 'student-1',
    stripe_invoice_id: 'in_1',
    status: 'open',
    currency: 'aud',
  };
  const line = {
    id: 'line-1',
    invoice_id: 'invoice-1',
    sessions_students_id: 'ss-1',
    stripe_invoice_item_id: 'ii_1',
    amount_cents: 9000,
    line_kind: 'session_charge',
    is_fee: false,
  };
  const session = {
    id: 'session-1', subject_id: 'subject-1', class_id: null, billing_type: 'CLASS',
    start_at: '2030-05-02T06:00:00.000Z', end_at: '2030-05-02T07:00:00.000Z',
  };
  const charge = { amountCents: 9000, currency: 'AUD' };
  const state = {
    adjustment,
    adjustments: [adjustment],
    optInFailureId: null as string | null,
    invoice,
    providerInvoice: { ...invoice, id: invoice.stripe_invoice_id },
    providerLineAmount: line.amount_cents,
    providerFeeAmount: 40,
    line,
    feeLines: [] as Array<{ id: string; stripe_invoice_item_id: string; amount_cents: number; is_fee: boolean }>,
    reviewedCredit: {
      invoice: invoice.id,
      invoiceStatus: invoice.status,
      stripeInvoiceId: invoice.stripe_invoice_id,
      currency: invoice.currency,
      sourceLine: line.id,
      sourceStripeLineId: line.stripe_invoice_item_id,
      sourceLineCents: line.amount_cents,
      feeLines: [] as Array<{ id: string; amount_cents: number; stripe_invoice_item_id: string }>,
      amountCents: line.amount_cents,
    },
    stripeLineId: 'il_1',
    error: new Stripe.errors.StripeConnectionError({
      type: 'api_error',
      message: 'Connection lost',
    }) as Error | null,
    saveError: false,
    creditSaveError: false,
    obligationCurrent: true,
    loseResponse: false,
    calls: [] as Array<{ params: Stripe.CreditNoteCreateParams; key: string | undefined }>,
    credits: [] as Array<Record<string, unknown>>,
    remoteCredits: [] as Stripe.CreditNote[],
    routeChanged: false,
    changeRouteOnCredit: false,
    attendanceChangesDuringRead: false,
    attendanceChangesDuringCredit: false,
    creditSourceChangesDuringRead: null as 'provider status' | 'local fee' | null,
    creditPreviews: 0,
    routeReads: 0,
    paginatedLines: false,
    stripePageCursors: [] as Array<string | undefined>,
    persistedCharge: false,
    reviewedAutomaticCharge: false,
    reopenedNativeCharge: false,
    changeRouteOnItems: false,
    changeRouteAfterFinalization: false,
    changeProviderDraft: null as 'card' | 'line' | null,
    changeFinalizedInvoice: null as 'card' | 'total' | 'missing-line' | 'duplicate-line' | 'uncollectible' | 'void' | null,
    failFinalizationBeforeSend: false,
    dependencyChecks: 0,
    creditVoidsBeforeFinalization: false,
    creditVoidsDuringReferenceWrite: false,
    draftAmountChangesDuringReferenceWrite: false,
    draftAmountChangesDuringCreditRead: false,
    draftAmountChangesDuringFinalCreditRead: false,
    replacementWaivedDuringFinalCreditRead: false,
    requiredCreditVoided: false,
    providerPrerequisite: null as Stripe.CreditNote | null,
    providerPrerequisiteReads: 0,
    unsupportedOriginalInvoiceStatus: null as 'uncollectible' | 'disputed' | null,
    providerOriginalInvoiceIssue: null as 'uncollectible' | 'disputed' | null,
    providerOriginalInvoiceIssueAfterPause: null as 'uncollectible' | 'disputed' | null,
    providerOriginalDisputeStatus: 'needs_response' as Stripe.Dispute.Status,
    disputeDuringCreditPreview: false,
    routeChangesDuringCreditRead: false,
    failInvoiceSaveOnce: false,
    loseReviewedDeleteResponse: false,
    failReviewedDeleteBeforeSend: false,
    failReviewedReservationSettlement: false,
    deferredCollection: null as 'automatic' | 'manual' | null,
    loseDraftCreationResponse: false,
    loseDeferredFinalizationResponse: false,
    draftCreateReplays: 0,
    hideUnacknowledgedDraftOnce: false,
    failRecoveredDraftReadOnce: false,
    creditVoidsDuringDraftRead: false,
    deferredFinalizationUncollectible: false,
    postIssueReconciliations: 0,
    failDeferredPrerequisite: false,
    recoveredAmountDue: null as number | null,
    draftKeys: [] as string[],
    paymentConfirmedFromBalance: false,
    dependencyVoidsWhileReadingProvider: false,
    invoiceStartingBalance: 0,
    invoiceDue: 0,
    loseFinalizationResponse: false,
    reconciliationEnqueues: 0,
    invoiceItemCreates: 0,
    chargeRef: null as string | null,
    providerCharge: null as Stripe.Invoice | null,
    finalizations: 0,
    collectionEnables: 0,
    losePausedFinalizationResponse: false,
    changeRouteAfterPause: false,
    deletedDrafts: 0,
    invoiceCreates: 0,
    chargeLines: [] as Record<string, unknown>[],
    chargeReceipt: false,
    failCompletion: false,
    failHoldCompletion: false,
    notify: false,
    notificationTransport: true,
  };
  const supabase = {
    rpc(name: string, args: Record<string, unknown>) {
      if (name.startsWith('claim_session_billing_adjustments')) {
        const claimed = state.adjustments.filter((row) =>
          !['failed', 'succeeded', 'superseded'].includes(String(row.status))
        );
        for (const row of claimed) {
          row.status = 'processing';
          row.attempt_count = Number(row.attempt_count) + 1;
        }
        return Promise.resolve({ data: structuredClone(claimed), error: null });
      }
      if (name === 'enqueue_session_billing_adjustment') {
        if (args.p_depends_on_adjustment_id === adjustment.id) state.postIssueReconciliations++;
        const row = state.adjustments.find((item) =>
          item.sessions_students_id === args.p_sessions_students_id
        )!;
        row.reason_note = args.p_reason_note;
        if (!state.obligationCurrent && (state.chargeLines.length > 0 || state.credits.length > 0)) {
          if (state.credits.length > 0) expect(args.p_depends_on_adjustment_id).toBe(adjustment.id);
          state.reconciliationEnqueues++;
          return Promise.resolve({ data: 'new-native-credit', error: null });
        }
        return Promise.resolve({ data: state.obligationCurrent ? row.id : null, error: null });
      }
      if (name === 'get_session_billing_credit_dispatch') {
        state.dependencyChecks++;
        expect(args.p_adjustment).toBe(adjustment.id);
        return Promise.resolve({ data: {
          hold: state.unsupportedOriginalInvoiceStatus
            ? `The original invoice is ${state.unsupportedOriginalInvoiceStatus}. Review Billing Adjustments before collecting the replacement charge.`
            : state.requiredCreditVoided ? 'A required credit was voided.' : null,
          credits: state.providerPrerequisite && !state.requiredCreditVoided ? [{
            creditNoteId: 'cn_fictional_prerequisite', invoiceId: 'in_fictional_original',
            currency: 'aud', amountCents: 9000,
          }] : [],
        }, error: null });
      }
      if (name === 'reserve_invoice_sessions') {
        if (state.reopenedNativeCharge) expect(args.p_operation_id).not.toBe(adjustment.id);
        else expect(args.p_operation_id).toBe(adjustment.id);
        return Promise.resolve({ data: true, error: null });
      }
      if (name === 'settle_runner_invoice_reservations') {
        expect(args.p_stripe_invoice_id).toBe(state.providerCharge?.id ?? state.chargeRef ?? adjustment.reviewed_stripe_invoice_id);
        if (state.failReviewedReservationSettlement) {
          state.failReviewedReservationSettlement = false;
          return Promise.resolve({ data: null, error: new Error('Reservation settlement failed') });
        }
        state.chargeRef = null;
        return Promise.resolve({ data: 1, error: null });
      }
      if (name === 'finish_reviewed_draft_deletion') {
        const row = state.adjustments.find((candidate) => candidate.id === args.p_adjustment)!;
        expect(row.reviewed_draft_deletion_pending).toBe(true);
        expect(row.reviewed_stripe_invoice_id).toBe(args.p_stripe_invoice_id);
        expect(row.attempt_count).toBe(args.p_attempt);
        const reason = row.reviewed_draft_hold_reason ?? (state.obligationCurrent
          ? 'The booking became payable again while its reviewed draft was deleted. Review Billing Adjustments.' : null);
        Object.assign(row, {
          status: reason ? 'failed' : 'superseded', last_error: reason,
          reviewed_stripe_invoice_id: null, reviewed_draft_deletion_pending: false, reviewed_draft_hold_reason: null,
        });
        return Promise.resolve({ data: row.status, error: null });
      }
      if (name === 'get_admin_agent_billing_dispatch') {
        state.routeReads++;
        if (state.requiredCreditVoided || (state.creditVoidsBeforeFinalization && state.routeReads > 1)) {
          return Promise.resolve({ data: null, error: {
            code: 'PT409',
            message: 'A required credit was voided. Review Billing Adjustments before collecting the replacement charge.',
          } });
        }
        if (state.unsupportedOriginalInvoiceStatus) return Promise.resolve({
          data: null,
          error: {
            code: 'PT409',
            message: `The original invoice is ${state.unsupportedOriginalInvoiceStatus}. Review Billing Adjustments before collecting the replacement charge.`,
          },
        });
        if (state.routeChanged) return Promise.resolve({
          data: null,
          error: { code: 'PT409', message: 'Payment or invoice recipients changed after approval.' },
        });
        return Promise.resolve({
          error: null,
          data: {
            proposalId: 'fictional-reviewed-proposal',
            studentId: invoice.student_id,
            studentEmail: 'fictional@example.test',
            parentEmails: [],
            billing: state.reviewedAutomaticCharge ? {
              stripe_customer_id: 'cus_reviewed', auto_bill_enabled: true, invoice_email_to_student: false,
              invoice_email_to_parents: false, payment_methods: [{ stripe_payment_method_id: 'pm_reviewed', card_country: 'AU' }],
            } : state.notify ? { invoice_email_to_student: true } : null,
            ...(state.reviewedAutomaticCharge ? { session, charge, prerequisiteCredits: state.providerPrerequisite ? [{
              creditNoteId: 'cn_fictional_prerequisite', invoiceId: 'in_fictional_original',
              currency: 'aud', amountCents: 9000,
            }] : [] } : { credit: state.reviewedCredit }),
          },
        });
      }
      if (name === 'fail_session_billing_adjustment') {
        state.adjustments.find((row) => row.id === args.p_adjustment_id)!.status = 'retryable';
        return Promise.resolve({ data: null, error: null });
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    from(table: string) {
      let single = false;
      const filters: Array<[string, unknown]> = [];
      let patch: Record<string, unknown> | undefined;
      let deleted = false;
      let inserted = false;
      const builder = {
        select: (_columns?: string) => builder,
        limit: (_count: number) => builder,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        is: (column: string, value: unknown) => {
          filters.push([column, value]);
          return builder;
        },
        in: (_column: string, _value: unknown) => builder,
        single: () => {
          single = true;
          return builder;
        },
        maybeSingle: () => {
          single = true;
          return builder;
        },
        update: (value: Record<string, unknown>) => {
          patch = value;
          return builder;
        },
        delete: () => {
          deleted = true;
          return builder;
        },
        insert: () => {
          inserted = true;
          return builder;
        },
        upsert: (value: Record<string, unknown>) => {
          patch = value;
          return builder;
        },
        then(resolve: (result: { data: unknown; error: Error | null }) => unknown) {
          const selectedAdjustments = state.adjustments.filter((row) =>
            filters.every(([column, value]) => row[column] === value)
          );
          if (patch && table === 'session_billing_adjustments') {
            if ((state.failCompletion && patch.status === 'succeeded') || (state.failHoldCompletion && patch.status === 'failed')) {
              return Promise.resolve(resolve({ data: null, error: new Error('Completion write failed') }));
            }
            if (
              patch.stripe_credit_note_request_version &&
              selectedAdjustments.some((row) => row.id === state.optInFailureId)
            ) {
              return Promise.resolve(
                resolve({ data: null, error: new Error('Opt-in write failed') }),
              );
            }
            if (state.saveError && patch.stripe_credit_note_command) {
              return Promise.resolve(
                resolve({ data: null, error: new Error('Database unavailable') }),
              );
            }
            for (const row of selectedAdjustments) {
              Object.assign(row, structuredClone(patch));
              if (patch.reviewed_stripe_invoice_id && state.creditVoidsDuringReferenceWrite) {
                state.requiredCreditVoided = true;
              }
              if (patch.reviewed_stripe_invoice_id && state.draftAmountChangesDuringReferenceWrite) {
                state.providerCharge!.total += 200;
                state.providerCharge!.lines.data[0].amount += 200;
              }
              if (patch.stripe_credit_note_command) {
                row.stripe_credit_note_requested_at = new Date().toISOString();
              }
            }
          }
          if (patch && table === 'credit_notes') {
            if (state.creditSaveError) {
              return Promise.resolve(
                resolve({ data: null, error: new Error('Credit persistence failed') }),
              );
            }
            state.credits.push(structuredClone(patch));
          }
          if (table === 'invoice_session_reservations') {
            if (deleted) state.chargeRef = null;
            if (patch) state.chargeRef = String(patch.stripe_invoice_id);
            const reservation = state.chargeRef ? { stripe_invoice_id: state.chargeRef, sessions_students_id: 'ss-1' } : null;
            return Promise.resolve(resolve({ data: single ? reservation : reservation ? [reservation] : [], error: null }));
          }
          if (table === 'invoice_items' && patch && state.reviewedAutomaticCharge) {
            state.chargeLines.push(...structuredClone(patch as unknown as Record<string, unknown>[]));
          }
          if (table === 'invoices' && inserted) {
            if (state.failInvoiceSaveOnce) {
              state.failInvoiceSaveOnce = false;
              return Promise.resolve(resolve({ data: null, error: new Error('Fictional local invoice write failed') }));
            }
            state.chargeReceipt = true;
          }
          const rows = table === 'invoice_items'
            ? (filters.some(([column]) => column === 'billing_adjustment_id')
              ? (state.persistedCharge ? [{ id: 'issued-line', invoices: { stripe_invoice_id: 'in_synthetic_charge' } }] : []) : [line, ...state.feeLines])
            : table === 'invoices'
            ? (!state.reviewedAutomaticCharge || state.chargeReceipt ? [invoice] : [])
            : table === 'sessions_students' && state.reviewedAutomaticCharge
            ? [{ id: 'ss-1', student_id: invoice.student_id, session_id: session.id }]
            : table === 'sessions' && state.reviewedAutomaticCharge
            ? [session]
            : table === 'subjects' && state.reviewedAutomaticCharge
            ? [{ id: session.subject_id, name: 'Fictional Subject' }]
            : table === 'students_billing' && state.deferredCollection
            ? [{ student_id: invoice.student_id, stripe_customer_id: 'cus_reviewed', invoice_email_to_student: false,
              invoice_email_to_parents: false, auto_bill_enabled: state.deferredCollection === 'automatic' }]
            : table === 'student_payment_methods' && state.deferredCollection === 'automatic'
            ? [{ student_id: invoice.student_id, stripe_payment_method_id: 'pm_reviewed', card_country: 'AU' }]
            : table === 'billing_pricing' && state.deferredCollection
            ? [{ billing_type: 'CLASS', hourly_rate_cents: 9000, currency: 'AUD' }]
            : table === 'session_billing_adjustments'
            ? selectedAdjustments
            : [];
          return Promise.resolve(resolve({ data: single ? rows[0] ?? null : rows, error: null }));
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  const stripe = {
    customers: { retrieve: () => Promise.resolve({ id: 'cus_reviewed', email: 'fictional@example.test' }) },
    invoices: {
      async retrieve(id: string, params?: Stripe.InvoiceRetrieveParams) {
        if (state.failRecoveredDraftReadOnce && id === 'in_synthetic_charge') {
          state.failRecoveredDraftReadOnce = false;
          throw state.error;
        }
        if (state.routeChangesDuringCreditRead && id === 'in_1' && params?.expand?.includes('charge')) {
          state.routeChanged = true;
        }
        if (id === 'in_fictional_original') {
          return {
            id, currency: 'aud', status: state.providerOriginalInvoiceIssue === 'uncollectible' ? 'uncollectible' : 'paid',
            charge: { id: 'ch_fictional_original', disputed: state.providerOriginalInvoiceIssue === 'disputed' },
          };
        }
        if (state.reviewedAutomaticCharge && !state.providerCharge && adjustment.reviewed_draft_deletion_pending) {
          throw new Stripe.errors.StripeInvalidRequestError({ type: 'invalid_request_error', code: 'resource_missing' });
        }
        if (state.creditVoidsDuringDraftRead && state.providerCharge?.status === 'draft' && state.providerCharge.total) {
          state.providerPrerequisite!.status = 'void';
          state.creditVoidsDuringDraftRead = false;
        }
        return state.reviewedAutomaticCharge ? state.providerCharge : state.providerInvoice;
      },
      async *list() {
        if (state.hideUnacknowledgedDraftOnce) {
          state.hideUnacknowledgedDraftOnce = false;
          return;
        }
        if (state.providerCharge) yield state.providerCharge;
      },
      create: (params: Stripe.InvoiceCreateParams, options: Stripe.RequestOptions) => {
        const key = options.idempotencyKey!;
        if (state.draftKeys.includes(key)) {
          expect(state.deferredCollection).toBeTruthy();
          state.draftCreateReplays++;
          if (!state.providerCharge) throw new Error('Replayed the key for a deleted draft');
          return Promise.resolve(state.providerCharge);
        }
        state.invoiceCreates++;
        state.draftKeys.push(key);
        expect(params.auto_advance).toBe(false);
        if (params.collection_method === 'charge_automatically') expect(params.default_payment_method).toBe('pm_reviewed');
        state.providerCharge = {
          id: state.deferredCollection ? 'in_synthetic_charge_' + state.invoiceCreates : 'in_synthetic_charge',
          status: 'draft', customer: 'cus_reviewed', collection_method: params.collection_method,
          default_payment_method: params.default_payment_method, auto_advance: false, metadata: params.metadata,
          currency: 'aud', total: 0, lines: { data: [], has_more: false },
        } as unknown as Stripe.Invoice;
        if (state.loseDraftCreationResponse) {
          state.loseDraftCreationResponse = false;
          return Promise.reject(state.error);
        }
        return Promise.resolve(state.providerCharge);
      },
      finalizeInvoice: (_id: string, params: Stripe.InvoiceFinalizeInvoiceParams) => {
        state.finalizations++;
        expect(params?.auto_advance).toBe(state.deferredCollection === 'automatic' ? true
          : state.deferredCollection === 'manual' ? undefined : false);
        if (state.failFinalizationBeforeSend) return Promise.reject(state.error);
        const invoice = state.providerCharge!;
        invoice.status = 'open';
        invoice.starting_balance = state.invoiceStartingBalance;
        invoice.amount_due = invoice.amount_remaining = Math.max(0, invoice.total + invoice.starting_balance);
        invoice.amount_paid = 0;
        state.invoiceDue = invoice.amount_due;
        if (invoice.amount_due === 0) {
          invoice.status = 'paid';
          state.paymentConfirmedFromBalance = true;
        }
        if (state.deferredFinalizationUncollectible) invoice.status = 'uncollectible';
        if (state.changeFinalizedInvoice === 'card') invoice.default_payment_method = 'pm_changed_after_finalizing';
        if (state.changeFinalizedInvoice === 'total') invoice.total = 9200;
        if (state.changeFinalizedInvoice === 'void') invoice.status = 'void';
        if (state.changeFinalizedInvoice === 'missing-line') invoice.lines.data = [];
        if (state.changeFinalizedInvoice === 'duplicate-line') {
          invoice.lines.data.push({ ...invoice.lines.data[0], id: 'second-provider-line' });
        }
        if (state.changeRouteAfterPause) state.routeChanged = true;
        if (state.providerOriginalInvoiceIssueAfterPause) {
          state.providerOriginalInvoiceIssue = state.providerOriginalInvoiceIssueAfterPause;
        }
        if (state.loseDeferredFinalizationResponse) {
          state.loseDeferredFinalizationResponse = false;
          return Promise.reject(state.error);
        }
        return state.losePausedFinalizationResponse || (state.loseFinalizationResponse && invoice.status === 'void')
          ? Promise.reject(state.error) : Promise.resolve(invoice);
      },
      update: (_id: string, params: Stripe.InvoiceUpdateParams, options: Stripe.RequestOptions) => {
        state.collectionEnables++;
        expect(params).toEqual({
          auto_advance: true, default_payment_method: 'pm_reviewed',
          metadata: { admin_agent_collection_adjustment_id: 'adjustment-1' },
        });
        expect(options.idempotencyKey).toBe('admin-agent-collection:adjustment-1');
        const invoice = state.providerCharge!;
        invoice.status = state.changeFinalizedInvoice === 'uncollectible' ? 'uncollectible' : 'paid';
        invoice.metadata = params.metadata as Stripe.Metadata;
        invoice.attempted = true;
        if (state.recoveredAmountDue !== null) invoice.amount_due = state.recoveredAmountDue;
        invoice.amount_paid = invoice.amount_due;
        invoice.amount_remaining = 0;
        if (state.changeRouteAfterFinalization) state.routeChanged = true;
        return state.loseFinalizationResponse ? Promise.reject(state.error) : Promise.resolve(invoice);
      },
      del: () => {
        expect(state.providerCharge?.status).toBe('draft');
        if (state.failReviewedDeleteBeforeSend) {
          state.failReviewedDeleteBeforeSend = false;
          return Promise.reject(state.error);
        }
        state.deletedDrafts++;
        state.providerCharge = null;
        if (state.loseReviewedDeleteResponse) {
          state.loseReviewedDeleteResponse = false;
          return Promise.reject(state.error);
        }
        return Promise.resolve();
      },
      listLineItems: (_invoice: string, params?: Stripe.InvoiceListLineItemsParams) => {
        state.stripePageCursors.push(params?.starting_after);
        if (state.attendanceChangesDuringRead) state.obligationCurrent = false;
        if (state.creditSourceChangesDuringRead === 'provider status') state.providerInvoice.status = 'paid';
        if (state.creditSourceChangesDuringRead === 'local fee') {
          state.feeLines = state.feeLines.map((fee) => ({ ...fee, amount_cents: fee.amount_cents + 5 }));
        }
        if (state.paginatedLines && !params?.starting_after) {
          return Promise.resolve({ data: [{ id: 'il_unrelated' }], has_more: true });
        }
        return Promise.resolve({ data: [
          { id: state.stripeLineId, invoice_item: 'ii_1', amount: state.providerLineAmount, currency: 'aud' },
          ...state.feeLines.map((line) => ({
            id: 'il_fee', invoice_item: line.stripe_invoice_item_id, amount: state.providerFeeAmount, currency: 'aud',
          })),
        ], has_more: false });
      },
    },
    invoiceItems: {
      create: (params: Stripe.InvoiceItemCreateParams) => {
        state.invoiceItemCreates++;
        state.providerCharge!.total = params.amount!;
        state.providerCharge!.lines.data.push({
          id: 'il_synthetic_charge', invoice_item: 'ii_synthetic_charge', amount: params.amount,
          currency: 'aud', description: params.description, metadata: params.metadata,
        } as Stripe.InvoiceLineItem);
        if (state.changeRouteOnItems) state.routeChanged = true;
        if (state.changeProviderDraft === 'card') state.providerCharge!.default_payment_method = 'pm_changed';
        if (state.changeProviderDraft === 'line') state.providerCharge!.lines.data.push({
          id: 'il_extra', amount: 100, currency: 'aud',
        } as Stripe.InvoiceLineItem);
        return Promise.resolve({ id: 'ii_synthetic_charge' });
      },
    },
    disputes: {
      async *list({ charge }: Stripe.DisputeListParams) {
        expect(charge).toBe('ch_fictional_original');
        yield { id: 'dp_fictional_original', status: state.providerOriginalDisputeStatus };
      },
    },
    creditNotes: {
      async retrieve(id: string) {
        expect(id).toBe('cn_fictional_prerequisite');
        state.providerPrerequisiteReads++;
        if (state.failDeferredPrerequisite && state.invoiceCreates === 1) {
          throw new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'Fictional credit lookup timed out' });
        }
        if (state.replacementWaivedDuringFinalCreditRead && state.providerPrerequisiteReads === 2) {
          state.obligationCurrent = false;
        }
        if (state.dependencyVoidsWhileReadingProvider) state.requiredCreditVoided = true;
        if ((state.draftAmountChangesDuringCreditRead ||
          (state.draftAmountChangesDuringFinalCreditRead && state.providerPrerequisiteReads === 2)) &&
          state.providerCharge?.status === 'draft') {
          state.providerCharge.total += 200;
          state.providerCharge.lines.data[0].amount += 200;
        }
        if (!state.providerPrerequisite) throw new Error('No fictional prerequisite credit');
        return state.providerPrerequisite;
      },
      async *list() {
        yield* state.remoteCredits;
      },
      preview(params: Stripe.CreditNotePreviewParams) {
        state.creditPreviews++;
        if (state.disputeDuringCreditPreview) {
          Object.assign(state.providerInvoice, { charge: { id: 'ch_fictional_original', disputed: true } });
        }
        return Promise.resolve({
          amount: params.lines?.reduce((total, line) => total + (line.amount ?? 0), 0) ?? 0,
          currency: state.providerInvoice.currency,
          type: state.providerInvoice.status === 'paid' ? 'post_payment' : 'pre_payment',
        });
      },
      create(params: Stripe.CreditNoteCreateParams, options: Stripe.RequestOptions) {
        state.calls.push({ params: structuredClone(params), key: options.idempotencyKey });
        if (state.error) return Promise.reject(state.error);
        const credit = {
          id: 'cn_1',
          amount: 9000,
          currency: 'aud',
          reason: 'order_change',
          status: 'issued',
          metadata: params.metadata,
          memo: params.memo,
          number: 'CN-1',
        } as Stripe.CreditNote;
        state.remoteCredits.push(credit);
        if (state.changeRouteOnCredit) state.routeChanged = true;
        if (state.attendanceChangesDuringCredit) state.obligationCurrent = false;
        if (state.loseResponse) {
          return Promise.reject(
            new Stripe.errors.StripeConnectionError({
              type: 'api_error',
              message: 'Response lost after create',
            }),
          );
        }
        return Promise.resolve(credit);
      },
    },
  } as unknown as Stripe;
  return {
    state,
    useReviewedAutomaticCharge: () => {
      state.reviewedAutomaticCharge = true;
      adjustment.kind = 'session_charge';
      adjustment.admin_agent_billing_review = {
        student: invoice.student_id, customerId: 'cus_reviewed', paymentMethodId: 'pm_reviewed',
        proposal: 'fictional-reviewed-proposal',
        price: { charge, session: { id: session.id, startAt: session.start_at } },
      };
    },
    run: () =>
      processSessionBillingAdjustments({
        supabase,
        stripe,
        isStripeTestKey: true,
        isStripeLiveKey: false,
        ...(state.notify && state.notificationTransport ? { resendApiKey: 'fictional-delivery-fixture' } : {}),
      }),
  };
}

describe('durable session credit retries', () => {
  for (const kind of ['session_charge', 'credit_note'] as const) {
    it(`holds an Agent ${kind} before provider dispatch when its approved routing changes`, async () => {
      const { state, run } = retryFixture();
      state.adjustment.kind = kind;
      state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
      state.routeChanged = true;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toBe('Payment or invoice recipients changed after approval.');
      expect(state.calls).toHaveLength(0);
      expect(await run()).toEqual({ claimed: 0, succeeded: 0, failed: 0 });
    });
  }

  for (const change of ['status', 'amount', 'fee', 'obligation', 'Stripe line'] as const) {
    it(`holds a still-unissued reviewed credit when its ${change} changes after saving the request`, async () => {
      const { state, run } = retryFixture();
      state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.stripe_credit_note_command).not.toBeNull();
      expect(state.remoteCredits).toHaveLength(0);

      if (change === 'status') state.invoice.status = 'paid';
      if (change === 'amount') state.line.amount_cents = 8000;
      if (change === 'fee') state.feeLines.push({ id: 'fee-line', stripe_invoice_item_id: 'ii_fee', amount_cents: 40, is_fee: true });
      if (change === 'obligation') state.obligationCurrent = false;
      if (change === 'Stripe line') state.stripeLineId = 'il_different';
      state.error = null;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.calls).toHaveLength(1);
      expect(state.credits).toHaveLength(0);
    });
  }

  it('retries an unchanged reviewed credit with the original immutable provider request', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    expect((await run()).failed).toBe(1);
    state.error = null;
    expect((await run()).succeeded).toBe(1);
    expect(state.calls).toHaveLength(2);
    expect(state.calls[1]).toEqual(state.calls[0]);
  });

  for (const drift of ['status', 'currency', 'source amount', 'fee amount'] as const) {
    it(`holds a reviewed credit when only the Stripe ${drift} changes`, async () => {
      const { state, run } = retryFixture();
      state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
      state.error = null;
      state.feeLines.push({ id: 'fee-line', stripe_invoice_item_id: 'ii_fee', amount_cents: 40, is_fee: true });
      state.reviewedCredit.feeLines.push({ id: 'fee-line', amount_cents: 40, stripe_invoice_item_id: 'ii_fee' });
      state.adjustment.amount_cents = state.reviewedCredit.amountCents = 9040;
      if (drift === 'status') state.providerInvoice.status = 'paid';
      if (drift === 'currency') state.providerInvoice.currency = 'usd';
      if (drift === 'source amount') state.providerLineAmount = 8000;
      if (drift === 'fee amount') state.providerFeeAmount = 25;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.calls).toHaveLength(0);
    });
  }

  for (const interruption of ['loseResponse', 'creditSaveError'] as const) {
    it(`reconciles an accepted Agent credit after ${interruption} and a subsequent recipient change`, async () => {
      const { state, run } = retryFixture();
      state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
      state.error = null;
      state[interruption] = true;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.credits).toHaveLength(0);
      expect(state.remoteCredits).toHaveLength(1);

      state[interruption] = false;
      state.routeChanged = true;
      expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
      expect(state.calls).toHaveLength(1);
      expect(state.credits).toHaveLength(1);
      expect(state.adjustment.status).toBe('succeeded');
      expect(state.adjustment.last_error).toBe('Credit processed. Review the changed invoice notification route.');
    });
  }

  it('finds the unchanged reviewed source and fee on the next Stripe invoice line page', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.error = null;
    state.paginatedLines = true;
    state.feeLines.push({ id: 'fee-line', stripe_invoice_item_id: 'ii_fee', amount_cents: 40, is_fee: true });
    state.reviewedCredit.feeLines.push({ id: 'fee-line', amount_cents: 40, stripe_invoice_item_id: 'ii_fee' });
    state.adjustment.amount_cents = state.reviewedCredit.amountCents = 9040;
    expect((await run()).succeeded).toBe(1);
    expect(state.stripePageCursors).toEqual([undefined, 'il_unrelated']);
    expect(state.calls[0].params.lines?.map((line) => line.invoice_line_item)).toEqual(['il_1', 'il_fee']);
  });

  for (const drift of ['provider status', 'local fee'] as const) {
    it(`holds a first credit when ${drift} changes during provider line loading`, async () => {
      const { state, run } = retryFixture();
      state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
      state.feeLines.push({ id: 'fee-line', stripe_invoice_item_id: 'ii_fee', amount_cents: 40, is_fee: true });
      state.reviewedCredit.feeLines.push({ id: 'fee-line', amount_cents: 40, stripe_invoice_item_id: 'ii_fee' });
      state.adjustment.amount_cents = state.reviewedCredit.amountCents = 9040;
      state.creditSourceChangesDuringRead = drift;
      state.error = null;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.creditPreviews).toBe(1);
      expect(state.calls).toHaveLength(0);
      expect(state.credits).toHaveLength(0);
    });
  }

  for (const reference of ['invoice', 'source', 'fee'] as const) {
    it(`holds a substituted Stripe ${reference} reference even when local ids and amounts match`, async () => {
      const { state, run } = retryFixture();
      state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
      state.feeLines.push({ id: 'fee-line', stripe_invoice_item_id: 'ii_fee', amount_cents: 40, is_fee: true });
      state.reviewedCredit.feeLines.push({ id: 'fee-line', amount_cents: 40, stripe_invoice_item_id: 'ii_fee' });
      state.adjustment.amount_cents = state.reviewedCredit.amountCents = 9040;
      if (reference === 'invoice') state.invoice.stripe_invoice_id = 'in_other';
      if (reference === 'source') state.line.stripe_invoice_item_id = 'ii_other';
      if (reference === 'fee') state.feeLines[0].stripe_invoice_item_id = 'ii_other_fee';
      state.error = null;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.creditPreviews).toBe(0);
      expect(state.calls).toHaveLength(0);
    });
  }

  it('holds first credit dispatch when attendance became payable while Stripe lines loaded', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.attendanceChangesDuringRead = true;
    state.error = null;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.last_error).toContain('no longer the current Session obligation');
    expect(state.calls).toHaveLength(0);
    expect(state.credits).toHaveLength(0);
  });

  it('reconciles payable attendance recorded during credit issuance using the saved credit', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.attendanceChangesDuringCredit = true;
    state.error = null;
    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.calls).toHaveLength(1);
    expect(state.credits).toHaveLength(1);
    expect(state.reconciliationEnqueues).toBe(1);
  });

  it('saves a credit without notifying a recipient whose routing changes during issuance', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.error = null;
    state.changeRouteOnCredit = true;
    state.notify = true;
    const originalFetch = globalThis.fetch;
    let notificationCalls = 0;
    globalThis.fetch = () => {
      notificationCalls++;
      throw new Error('Unexpected fictional notification request');
    };
    try {
      expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
      expect(state.routeReads).toBe(4);
      expect(state.credits).toHaveLength(1);
      expect(state.adjustment.last_error).toBe('Credit processed. Review the invoice notification.');
      expect(notificationCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('settles the issued reviewed credit when its notification cannot be delivered', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.error = null;
    state.notify = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.adjustment.status).toBe('succeeded');
    expect(state.adjustment.last_error).toBe('Credit processed. Review the invoice notification.');
    expect(state.credits).toHaveLength(1);
    expect((await run()).claimed).toBe(0);
    expect(state.calls).toHaveLength(1);
  });

  it('records the skipped reviewed notification when the transport is unavailable', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.error = null;
    state.notify = true;
    state.notificationTransport = false;
    const originalFetch = globalThis.fetch;
    let notificationCalls = 0;
    globalThis.fetch = () => {
      notificationCalls++;
      throw new Error('Unexpected fictional notification request');
    };
    try {
      expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
      expect(state.adjustment.last_error).toBe('Credit processed. Review the invoice notification.');
      expect(state.credits).toHaveLength(1);
      expect(notificationCalls).toBe(0);
      expect((await run()).claimed).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rechecks the approved card after attaching items to the paused draft', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.changeRouteOnItems = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.routeReads).toBe(2);
    expect(state.finalizations).toBe(0);
    expect(state.deletedDrafts).toBe(1);
    expect(state.adjustment.status).toBe('failed');
    expect(state.adjustment.last_error).toBe('Payment or invoice recipients changed after approval.');
  });

  for (const field of ['card', 'line'] as const) {
    it(`holds a paused invoice after its provider ${field} changes independently of the approved route`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.changeProviderDraft = field;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.finalizations).toBe(0);
      expect(state.deletedDrafts).toBe(field === 'line' ? 0 : 1);
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toContain(field === 'line' ? 'contains unrelated invoice lines' : 'reserved Stripe draft changed');
      if (field === 'line') expect(state.providerCharge?.lines.data).toHaveLength(2);
    });
  }

  it('resumes the known paused invoice and its exact line on retry without a new provider draft', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.failFinalizationBeforeSend = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.chargeRef).toBe('in_synthetic_charge');
    expect(state.providerCharge?.status).toBe('draft');
    state.failFinalizationBeforeSend = false;
    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.invoiceCreates).toBe(1);
    expect(state.invoiceItemCreates).toBe(1);
    expect(state.finalizations).toBe(2);
    expect(state.chargeRef).toBeNull();
  });

  for (const [field, loseResponse] of [['total', false], ['card', true]] as const) {
    it(`retains the issued invoice for reconciliation when its ${field} differs from approval`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.changeFinalizedInvoice = field;
      state.losePausedFinalizationResponse = loseResponse;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      if (loseResponse) {
        expect(state.adjustment.status).toBe('retryable');
        expect(state.chargeRef).toBe('in_synthetic_charge');
        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      }
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toContain('issued Stripe invoice differs from the approved charge');
      expect(state.collectionEnables).toBe(0);
      expect(state.chargeReceipt).toBe(true);
      expect(state.chargeLines).toMatchObject([{
        billing_adjustment_id: 'adjustment-1', invoice_id: 'invoice-1', stripe_invoice_item_id: 'ii_synthetic_charge',
      }]);
      expect(state.finalizations).toBe(1);
      expect(state.chargeRef).toBeNull();
    });
  }

  it('retains the matched invoice and keeps uncollectible payment in reconciliation', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.changeFinalizedInvoice = 'uncollectible';
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.reviewed_issued_invoice).toEqual({
      stripeInvoiceId: 'in_synthetic_charge', matchesApproval: true, collectionUncollectible: true,
    });
    expect(state.adjustment.status).toBe('failed');
    expect(state.adjustment.last_error).toContain('is uncollectible');
    expect(state.chargeLines).toHaveLength(1);
    expect(state.finalizations).toBe(1);
  });

  for (const phase of ['draftAmountChangesDuringReferenceWrite', 'draftAmountChangesDuringCreditRead',
    'draftAmountChangesDuringFinalCreditRead'] as const) {
    it(`leaves a fully funded invoice unfinalized when the draft changes during ${phase}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state[phase] = true;
      state.invoiceStartingBalance = -10000;
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status: 'issued',
      } as Stripe.CreditNote;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.finalizations).toBe(0);
      expect(state.paymentConfirmedFromBalance).toBe(false);
      expect(state.collectionEnables).toBe(0);
      expect(state.deletedDrafts).toBe(1);
      expect(state.adjustment.last_error).toContain('reserved Stripe draft changed');
    });
  }

  it('resumes a finalized paused invoice after losing the finalization acknowledgement', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.losePausedFinalizationResponse = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.providerCharge?.status).toBe('open');
    expect(state.collectionEnables).toBe(0);

    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.finalizations).toBe(1);
    expect(state.collectionEnables).toBe(1);
    expect(state.invoiceCreates).toBe(1);
    expect(state.chargeLines).toHaveLength(1);
  });

  it('holds collection when routing changes after paused finalization', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.losePausedFinalizationResponse = true;
    state.changeRouteAfterPause = true;

    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('retryable');
    expect(state.providerCharge?.status).toBe('open');
    expect(state.collectionEnables).toBe(0);

    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('failed');
    expect(state.adjustment.reviewed_issued_invoice).toMatchObject({
      stripeInvoiceId: 'in_synthetic_charge', matchesApproval: true, collectionHeld: true,
    });
    expect(state.chargeLines).toHaveLength(1);
    expect(state.invoiceCreates).toBe(1);
    expect(state.finalizations).toBe(1);
    expect(state.collectionEnables).toBe(0);
  });

  it('reopens a reviewed obligation through the native path after deleting its unfinalized draft', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.failFinalizationBeforeSend = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.providerCharge?.status).toBe('draft');
    expect(state.adjustment.reviewed_stripe_invoice_id).toBe('in_synthetic_charge');

    state.obligationCurrent = false;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 0 });
    expect(state.adjustment.status).toBe('superseded');
    expect(state.deletedDrafts).toBe(1);
    expect(state.providerCharge).toBeNull();
    expect(state.adjustment.reviewed_stripe_invoice_id).toBeNull();
    expect(state.chargeRef).toBeNull();

    state.obligationCurrent = true;
    state.failFinalizationBeforeSend = false;
    state.deferredCollection = 'automatic';
    state.reopenedNativeCharge = true;
    state.adjustment.status = 'pending';
    state.adjustment.attempt_count = 0;
    state.adjustment.admin_agent_billing_review = null;
    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(new Set(state.draftKeys).size).toBe(2);
    expect(state.draftCreateReplays).toBe(0);
    expect(state.invoiceCreates).toBe(2);
    expect(state.adjustment.status).toBe('succeeded');
    expect(state.chargeLines).toHaveLength(1);
  });

  for (const failure of ['delete acknowledgement', 'reservation settlement'] as const) {
    it(`recovers a superseded reviewed draft after losing its ${failure}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.failFinalizationBeforeSend = true;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });

      state.obligationCurrent = false;
      state.loseReviewedDeleteResponse = failure === 'delete acknowledgement';
      state.failReviewedReservationSettlement = failure === 'reservation settlement';
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('retryable');
      expect(state.adjustment.reviewed_draft_deletion_pending).toBe(true);
      expect(state.providerCharge).toBeNull();
      expect(state.chargeRef).toBe('in_synthetic_charge');

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 0 });
      expect(state.adjustment.status).toBe('superseded');
      expect(state.adjustment.reviewed_draft_deletion_pending).toBe(false);
      expect(state.adjustment.reviewed_stripe_invoice_id).toBeNull();
      expect(state.chargeRef).toBeNull();
      expect(state.deletedDrafts).toBe(1);
      expect(state.invoiceCreates).toBe(1);
      expect(state.collectionEnables).toBe(0);
    });
  }

  it('reconciles a provider invoice that finalized while its reviewed draft deletion was pending', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.failFinalizationBeforeSend = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });

    state.adjustment.reviewed_draft_deletion_pending = true;
    Object.assign(state.providerCharge!, { status: 'open', amount_due: 9000, amount_remaining: 9000, amount_paid: 0 });
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.last_error).toContain('finalized while its deletion was pending');
    expect(state.adjustment.reviewed_draft_deletion_pending).toBe(false);
    expect(state.chargeLines).toHaveLength(1);
    expect(state.deletedDrafts).toBe(0);
    expect(state.collectionEnables).toBe(0);
  });

  it('preserves the payable restoration when recovering a deleted reviewed draft', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.failFinalizationBeforeSend = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });

    state.obligationCurrent = false;
    state.loseReviewedDeleteResponse = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    state.obligationCurrent = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('failed');
    expect(state.adjustment.last_error).toContain('booking became payable again');
    expect(state.adjustment.reviewed_draft_deletion_pending).toBe(false);
    expect(state.adjustment.reviewed_stripe_invoice_id).toBeNull();
    expect(state.invoiceCreates).toBe(1);
    expect(state.deletedDrafts).toBe(1);
    expect(state.collectionEnables).toBe(0);
  });

  for (const failure of ['delete acknowledgement', 'delete request'] as const) {
    it(`preserves a reviewed route hold across a lost ${failure} and reverted routing`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.changeRouteOnItems = true;
      state.loseReviewedDeleteResponse = failure === 'delete acknowledgement';
      state.failReviewedDeleteBeforeSend = failure === 'delete request';
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.reviewed_draft_deletion_pending).toBe(true);
      expect(state.adjustment.reviewed_draft_hold_reason).toContain('Payment or invoice recipients changed');
      expect(state.providerCharge?.status ?? null).toBe(failure === 'delete request' ? 'draft' : null);

      state.routeChanged = false;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toContain('Payment or invoice recipients changed');
      expect(state.invoiceCreates).toBe(1);
      expect(state.deletedDrafts).toBe(1);
      expect(state.finalizations).toBe(0);
    });
  }

  it('holds an unissued reviewed credit when a provider dispute precedes the webhook', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.disputeDuringCreditPreview = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.last_error).toContain('The reviewed Stripe payment is disputed');
    expect(state.calls).toHaveLength(0);
    expect(state.credits).toHaveLength(0);
  });

  for (const visible of [true, false]) {
    it(`holds a stale reviewed draft creation when its original provider draft visibility is ${visible}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.loseDraftCreationResponse = true;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.reviewed_invoice_create_requested_at).toBeTruthy();
      expect(state.providerCharge?.status).toBe('draft');

      state.adjustment.reviewed_invoice_create_requested_at = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
      state.hideUnacknowledgedDraftOnce = !visible;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.last_error).toContain('reviewed Stripe draft creation needs Billing Adjustments');
      expect(state.invoiceCreates).toBe(1);
      expect(state.invoiceItemCreates).toBe(0);
      expect(state.finalizations).toBe(0);
    });
  }

  for (const binding of ['reservation', 'provider reference', 'interrupted recovery'] as const) {
    it(`holds an expired empty reviewed draft from its ${binding}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.loseDraftCreationResponse = true;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      state.adjustment.reviewed_invoice_create_requested_at =
        new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();

      if (binding === 'reservation') state.chargeRef = 'in_synthetic_charge';
      if (binding === 'provider reference') state.adjustment.reviewed_stripe_invoice_id = 'in_synthetic_charge';
      if (binding === 'interrupted recovery') {
        state.failRecoveredDraftReadOnce = true;
        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
        expect(state.adjustment.status).toBe('retryable');
        expect(state.adjustment.reviewed_stripe_invoice_id).toBe('in_synthetic_charge');
      }

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toContain('reviewed Stripe draft creation needs Billing Adjustments');
      expect(state.invoiceCreates).toBe(1);
      expect(state.invoiceItemCreates).toBe(0);
      expect(state.finalizations).toBe(0);
    });
  }

  it('keeps an unacknowledged reviewed create held through a waiver and restoration', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.loseDraftCreationResponse = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });

    const requestedAt = state.adjustment.reviewed_invoice_create_requested_at;
    state.obligationCurrent = false;
    state.hideUnacknowledgedDraftOnce = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('failed');
    expect(state.adjustment.reviewed_invoice_create_requested_at).toBe(requestedAt);

    state.obligationCurrent = true;
    expect(await run()).toEqual({ claimed: 0, succeeded: 0, failed: 0 });
    expect(state.invoiceCreates).toBe(1);
    expect(state.finalizations).toBe(0);
  });

  it('keeps the exact hold when a finalized draft loses its first local invoice write', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.failFinalizationBeforeSend = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });

    const hold = 'Payment or invoice recipients changed after approval.';
    state.adjustment.reviewed_draft_deletion_pending = true;
    state.adjustment.reviewed_draft_hold_reason = hold;
    Object.assign(state.providerCharge!, { status: 'open', amount_due: 9000, amount_remaining: 9000, amount_paid: 0 });
    state.failInvoiceSaveOnce = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('retryable');

    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.last_error).toBe(hold);
    expect(state.collectionEnables).toBe(0);
    expect(state.chargeLines).toHaveLength(1);
  });

  it('holds reviewed credit if recipient routing changes during the final provider invoice read', async () => {
    const { state, run } = retryFixture();
    state.adjustment.admin_agent_billing_review = { proposal: 'reviewed-proposal' };
    state.routeChangesDuringCreditRead = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.last_error).toContain('Payment or invoice recipients changed');
    expect(state.calls).toHaveLength(0);
    expect(state.credits).toHaveLength(0);
  });

  it('recovers a finalized automatic invoice after acknowledgement loss and route drift', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.loseFinalizationResponse = true;
    state.changeRouteAfterFinalization = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('retryable');
    expect(state.chargeRef).toBe('in_synthetic_charge');
    expect(state.providerCharge?.status).toBe('paid');
    state.obligationCurrent = false;
    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.routeReads).toBe(4);
    expect(state.finalizations).toBe(1);
    expect(state.collectionEnables).toBe(1);
    expect(state.invoiceCreates).toBe(1);
    expect(state.deletedDrafts).toBe(0);
    expect(state.chargeReceipt).toBe(true);
    expect(state.chargeLines).toMatchObject([{
      billing_adjustment_id: 'adjustment-1', amount_cents: 9000, sessions_students_id: 'ss-1',
      stripe_invoice_item_id: 'ii_synthetic_charge', invoice_id: 'invoice-1',
    }]);
    expect(state.chargeRef).toBeNull();
    expect(state.reconciliationEnqueues).toBe(1);
  });

  for (const phase of ['cleanup', 'reservation sweep'] as const) {
    it(`retains the provider reference when a lost finalization response is followed by void and ${phase}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.loseFinalizationResponse = true;
      if (phase === 'cleanup') state.changeFinalizedInvoice = 'void';
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('retryable');
      expect(state.adjustment.reviewed_stripe_invoice_id).toBe('in_synthetic_charge');
      if (phase === 'cleanup') expect(state.chargeRef).toBeNull();
      else {
        expect(state.chargeRef).toBe('in_synthetic_charge');
        state.providerCharge!.status = 'void';
        state.chargeRef = null;
      }

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.reviewed_issued_invoice).toEqual({
        stripeInvoiceId: 'in_synthetic_charge', matchesApproval: false,
      });
      expect(state.chargeLines).toHaveLength(0);
      expect(state.invoiceCreates).toBe(1);
      expect(state.finalizations).toBe(1);
    });
  }

  it('reconciles a finalized replacement when its required credit voids after the response is lost', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
    state.loseFinalizationResponse = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.reviewed_stripe_invoice_id).toBe('in_synthetic_charge');
    state.creditVoidsBeforeFinalization = true;

    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.chargeLines).toHaveLength(1);
    expect(state.invoiceCreates).toBe(1);
    expect(state.finalizations).toBe(1);
  });

  it('rechecks the required credit after recording the paused provider invoice reference', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
    state.creditVoidsDuringReferenceWrite = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.reviewed_stripe_invoice_id).toBeNull();
    expect(state.adjustment.last_error).toContain('A required credit was voided.');
    expect(state.finalizations).toBe(0);
  });

  for (const status of ['issued', 'void'] as const) {
    it(`checks a provider prerequisite that is ${status} while the local credit still says issued`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status,
      } as Stripe.CreditNote;

      await run();
      expect(state.requiredCreditVoided).toBe(false);
      expect(state.providerPrerequisiteReads).toBe(status === 'issued' ? 3 : 1);
      if (status === 'issued') {
        expect(state.finalizations).toBe(1);
        expect(state.adjustment.status).toBe('succeeded');
      } else {
        expect(state.collectionEnables).toBe(0);
        expect(state.adjustment.reviewed_stripe_invoice_id).toBeNull();
        expect(state.adjustment.status).toBe('failed');
        expect(state.adjustment.last_error).toContain('A required Stripe credit changed.');
      }
    });
  }

  it('holds deferred replacement billing before issuing when the local mirror has not seen a provider credit void', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.adjustment.admin_agent_billing_review = null;
    state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
    state.providerPrerequisite = {
      id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
      amount: 9000, currency: 'aud', status: 'void',
    } as Stripe.CreditNote;

    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.routeReads).toBe(0);
    expect(state.dependencyChecks).toBe(1);
    expect(state.providerPrerequisiteReads).toBe(1);
    expect(state.adjustment.last_error).toContain('A required Stripe credit changed.');
    expect(state.invoiceCreates).toBe(0);
    expect(state.finalizations).toBe(0);
    expect(state.collectionEnables).toBe(0);
  });

  for (const status of ['uncollectible', 'disputed'] as const) {
    it(`holds a replacement charge with a ${status} original after approval`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      if (status === 'disputed') state.adjustment.admin_agent_billing_review = null;
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.unsupportedOriginalInvoiceStatus = status;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.last_error).toContain(`The original invoice is ${status}.`);
      expect(state.invoiceCreates).toBe(0);
      expect(state.finalizations).toBe(0);
      expect(state.collectionEnables).toBe(0);
      expect(state.providerPrerequisiteReads).toBe(0);
    });
  }

  for (const issue of ['uncollectible', 'disputed'] as const) {
    for (const phase of ['before reviewed finalization', 'while paused', 'before deferred finalization'] as const) {
      it(`holds a provider-only original invoice ${issue} ${phase}`, async () => {
        const { state, run, useReviewedAutomaticCharge } = retryFixture();
        useReviewedAutomaticCharge();
        if (phase === 'before deferred finalization') {
          state.adjustment.admin_agent_billing_review = null;
          state.deferredCollection = 'manual';
        }
        state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
        state.providerPrerequisite = {
          id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
          amount: 9000, currency: 'aud', status: 'issued',
        } as Stripe.CreditNote;
        if (phase === 'while paused') state.providerOriginalInvoiceIssueAfterPause = issue;
        else state.providerOriginalInvoiceIssue = issue;

        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
        expect(state.adjustment.last_error).toContain(`is ${issue}. Review Billing Adjustments`);
        expect(state.finalizations).toBe(phase === 'while paused' ? 1 : 0);
        expect(state.collectionEnables).toBe(0);
      });
    }
  }

  it('allows a replacement when the provider confirms the original dispute was won', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
    state.providerPrerequisite = {
      id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
      amount: 9000, currency: 'aud', status: 'issued',
    } as Stripe.CreditNote;
    state.providerOriginalInvoiceIssue = 'disputed';
    state.providerOriginalDisputeStatus = 'won';

    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.finalizations).toBe(1);
    expect(state.collectionEnables).toBe(1);
  });

  it('holds collection if the local credit changes while checking the Stripe credit', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
    state.providerPrerequisite = {
      id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
      amount: 9000, currency: 'aud', status: 'issued',
    } as Stripe.CreditNote;
    state.dependencyVoidsWhileReadingProvider = true;

    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.providerPrerequisiteReads).toBe(1);
    expect(state.finalizations).toBe(0);
    expect(state.collectionEnables).toBe(0);
    expect(state.adjustment.last_error).toContain('A required credit was voided.');
  });

  for (const creditStatus of ['issued', 'void'] as const) {
    it(`checks prerequisite credit before applying a full customer balance when its provider status is ${creditStatus}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.invoiceStartingBalance = -9000;
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status: creditStatus,
      } as Stripe.CreditNote;

      const result = await run();
      expect(state.providerPrerequisiteReads).toBe(creditStatus === 'issued' ? 2 : 1);
      expect(state.finalizations).toBe(creditStatus === 'issued' ? 1 : 0);
      expect(state.paymentConfirmedFromBalance).toBe(creditStatus === 'issued');
      expect(state.collectionEnables).toBe(0);
      expect(result.succeeded).toBe(creditStatus === 'issued' ? 1 : 0);
    });
  }

  for (const route of ['reviewed', 'automatic', 'manual'] as const) {
    it(`holds ${route} finalization when the provider credit voids while the draft loads`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.invoiceStartingBalance = -9000;
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status: 'issued',
      } as Stripe.CreditNote;
      state.creditVoidsDuringDraftRead = true;
      if (route !== 'reviewed') {
        state.adjustment.admin_agent_billing_review = null;
        state.deferredCollection = route;
      }

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.finalizations).toBe(0);
      expect(state.collectionEnables).toBe(0);
      expect(state.paymentConfirmedFromBalance).toBe(false);
    });
  }

  for (const collection of ['automatic', 'manual'] as const) {
    for (const interrupted of ['create', 'finalize'] as const) {
      it(`recovers the same deferred ${collection} invoice after losing the ${interrupted} response`, async () => {
        const { state, run, useReviewedAutomaticCharge } = retryFixture();
        useReviewedAutomaticCharge();
        state.adjustment.admin_agent_billing_review = null;
        state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
        state.deferredCollection = collection;
        state.loseDraftCreationResponse = interrupted === 'create';
        state.hideUnacknowledgedDraftOnce = interrupted === 'create';
        state.loseDeferredFinalizationResponse = interrupted === 'finalize';

        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
        expect(state.adjustment.status).toBe('retryable');
        expect(state.providerCharge?.status).toBe(interrupted === 'create' ? 'draft' : 'open');
        if (interrupted === 'finalize') {
          state.requiredCreditVoided = true;
          state.obligationCurrent = false;
          // The exact invoice is still recoverable independently of reservations.
          state.chargeRef = null;
        }

        expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
        expect(state.invoiceCreates).toBe(1);
        expect(state.draftCreateReplays).toBe(interrupted === 'create' ? 1 : 0);
        expect(state.invoiceItemCreates).toBe(1);
        expect(state.finalizations).toBe(1);
        expect(state.deletedDrafts).toBe(0);
        expect(state.chargeLines).toHaveLength(1);
        expect(state.chargeLines[0].billing_adjustment_id).toBe('adjustment-1');
        expect(state.adjustment.status).toBe('succeeded');
      });
    }

    for (const change of ['new waiver', 'credit reversal'] as const) {
      it(`finds and deletes a deferred ${collection} draft with a lost create response after a ${change}`, async () => {
        const { state, run, useReviewedAutomaticCharge } = retryFixture();
        useReviewedAutomaticCharge();
        state.adjustment.admin_agent_billing_review = null;
        state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
        state.deferredCollection = collection;
        state.loseDraftCreationResponse = true;

        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
        expect(state.adjustment.status).toBe('retryable');
        state.obligationCurrent = change !== 'new waiver';
        state.requiredCreditVoided = change === 'credit reversal';
        const outcome = await run();
        expect(outcome.claimed).toBe(1);
        expect(state.adjustment.status).toBe(change === 'new waiver' ? 'superseded' : 'failed');
        expect(state.invoiceCreates).toBe(1);
        expect(state.draftCreateReplays).toBe(0);
        expect(state.finalizations).toBe(0);
        expect(state.deletedDrafts).toBe(1);
        expect(state.chargeRef).toBeNull();
      });
    }

    it(`keeps a deferred ${collection} invoice paused when the replacement is waived during the last credit read`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.admin_agent_billing_review = null;
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.deferredCollection = collection;
      state.invoiceStartingBalance = -9000;
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status: 'issued',
      } as Stripe.CreditNote;
      state.replacementWaivedDuringFinalCreditRead = true;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('retryable');
      expect(state.providerCharge?.status).toBe('draft');
      expect(state.finalizations).toBe(0);
      expect(state.paymentConfirmedFromBalance).toBe(false);
      expect(state.providerPrerequisite.status).toBe('issued');
      await run();
      expect(state.adjustment.status).toBe('superseded');
      expect(state.deletedDrafts).toBe(1);
      expect(state.finalizations).toBe(0);
    });

    it(`keeps a changed deferred ${collection} draft paused when the last provider credit read changes its amount`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.admin_agent_billing_review = null;
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.deferredCollection = collection;
      state.invoiceStartingBalance = -9000;
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status: 'issued',
      } as Stripe.CreditNote;
      state.draftAmountChangesDuringFinalCreditRead = true;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toContain('The deferred Stripe draft changed');
      expect(state.providerCharge?.total).toBe(9200);
      expect(state.finalizations).toBe(0);
      expect(state.deletedDrafts).toBe(0);
      expect(state.paymentConfirmedFromBalance).toBe(false);
    });

    for (const change of ['new waiver', 'credit reversal', 'pending deletion'] as const) {
      it(`preserves a deferred ${collection} draft with an unrelated line on ${change}`, async () => {
        const { state, run, useReviewedAutomaticCharge } = retryFixture();
        useReviewedAutomaticCharge();
        state.adjustment.admin_agent_billing_review = null;
        state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
        state.deferredCollection = collection;
        state.loseDraftCreationResponse = true;

        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
        expect(state.adjustment.status).toBe('retryable');
        const draft = state.providerCharge!;
        draft.lines.data.push({ id: 'il_unrelated_fictional', amount: 100, currency: 'aud' } as Stripe.InvoiceLineItem);
        if (change === 'pending deletion') {
          state.adjustment.deferred_invoice_attempt = {
            ...(state.adjustment.deferred_invoice_attempt as Record<string, unknown>),
            stripeInvoiceId: draft.id, deletingDraft: true,
          };
        }
        state.obligationCurrent = change !== 'new waiver';
        state.requiredCreditVoided = change === 'credit reversal';
        expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
        expect(state.adjustment.status).toBe('failed');
        expect(state.adjustment.last_error).toContain('contains unrelated invoice lines');
        expect(state.adjustment.deferred_invoice_attempt).toMatchObject({ stripeInvoiceId: draft.id });
        expect(state.providerCharge?.lines.data[0].id).toBe('il_unrelated_fictional');
        expect(state.deletedDrafts).toBe(0);
        expect(state.finalizations).toBe(0);
      });
    }

    it(`links an uncollectible deferred ${collection} invoice recovered after finalization acknowledgement loss`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.admin_agent_billing_review = null;
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.deferredCollection = collection;
      state.loseDeferredFinalizationResponse = true;
      state.deferredFinalizationUncollectible = true;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('failed');
      expect(state.adjustment.last_error).toContain('Review collection for the issued invoice');
      expect(state.finalizations).toBe(1);
      expect(state.chargeLines).toHaveLength(1);
      expect(state.postIssueReconciliations).toBe(0);
      expect(state.chargeRef).toBeNull();
    });

    it(`retries a deferred ${collection} invoice after safely deleting an unfinalized draft`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.adjustment.admin_agent_billing_review = null;
      state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
      state.deferredCollection = collection;
      state.providerPrerequisite = {
        id: 'cn_fictional_prerequisite', invoice: 'in_fictional_original',
        amount: 9000, currency: 'aud', status: 'issued',
      } as Stripe.CreditNote;
      state.failDeferredPrerequisite = true;

      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.status).toBe('retryable');
      expect(state.finalizations).toBe(0);
      expect(state.deletedDrafts).toBe(1);
      expect(state.chargeRef).toBeNull();

      state.failDeferredPrerequisite = false;
      expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
      expect(state.draftKeys).toHaveLength(2);
      expect(state.finalizations).toBe(1);
      expect(state.chargeLines).toHaveLength(1);
    });
  }

  it('reconciles a provider invoice that collected a greater amount than the approved charge', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.loseFinalizationResponse = true;
    state.recoveredAmountDue = 10000;

    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('retryable');
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.reviewed_issued_invoice).toEqual({
      stripeInvoiceId: 'in_synthetic_charge', matchesApproval: false,
    });
    expect(state.chargeLines).toHaveLength(1);
    expect(state.collectionEnables).toBe(1);
  });

  for (const balance of [-1000, 1000]) {
    it(`checks the finalized amount when the customer has balance ${balance}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.invoiceStartingBalance = balance;

      const result = await run();
      expect(state.invoiceDue).toBe(9000 + balance);
      expect(state.invoiceCreates).toBe(1);
      expect(state.finalizations).toBe(1);
      expect(state.collectionEnables).toBe(balance < 0 ? 1 : 0);
      expect(result.succeeded).toBe(balance < 0 ? 1 : 0);
      expect(state.chargeLines).toHaveLength(1);
    });
  }

  it('stops finalization when the replacement credit is voided after the charge was claimed', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.adjustment.depends_on_adjustment_id = 'fictional-source-credit';
    state.creditVoidsBeforeFinalization = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.last_error).toContain('A required credit was voided.');
    expect(state.finalizations).toBe(0);
    expect(state.deletedDrafts).toBe(1);
  });

  it('recovers the issued invoice after a completion failure and reservation settlement', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.failCompletion = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('retryable');
    expect(state.adjustment.reviewed_issued_invoice).toEqual({
      stripeInvoiceId: 'in_synthetic_charge', matchesApproval: true,
    });
    state.chargeRef = null;
    state.failCompletion = false;
    expect(await run()).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
    expect(state.adjustment.status).toBe('succeeded');
    expect(state.finalizations).toBe(1);
  });

  it('keeps a mismatched issued invoice held after losing the failed-status write and the reservation', async () => {
    const { state, run, useReviewedAutomaticCharge } = retryFixture();
    useReviewedAutomaticCharge();
    state.changeFinalizedInvoice = 'total';
    state.failHoldCompletion = true;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('retryable');
    expect(state.chargeLines).toHaveLength(1);
    expect(state.adjustment.reviewed_issued_invoice).toMatchObject({
      stripeInvoiceId: 'in_synthetic_charge', matchesApproval: false, collectionHeld: true,
    });
    state.chargeRef = null;
    state.failHoldCompletion = false;
    // Even if provider fields now look right, the issued mismatch was recorded.
    state.providerCharge!.total = 9000;
    expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
    expect(state.adjustment.status).toBe('failed');
    expect(state.finalizations).toBe(1);
  });

  for (const drift of ['missing-line', 'duplicate-line'] as const) {
    it(`keeps the issued provider reference without attributing a ${drift}`, async () => {
      const { state, run, useReviewedAutomaticCharge } = retryFixture();
      useReviewedAutomaticCharge();
      state.changeFinalizedInvoice = drift;
      expect(await run()).toEqual({ claimed: 1, succeeded: 0, failed: 1 });
      expect(state.adjustment.reviewed_issued_invoice).toMatchObject({
        stripeInvoiceId: 'in_synthetic_charge', matchesApproval: false, collectionHeld: true,
      });
      expect(state.chargeLines).toHaveLength(0);
      expect(state.adjustment.status).toBe('failed');
      expect(state.chargeRef).toBe('in_synthetic_charge');
      expect(state.finalizations).toBe(1);
    });
  }

  it('issues a credit against a manually linked Stripe invoice line', async () => {
    const { state, run } = retryFixture();
    state.line.stripe_invoice_item_id = state.stripeLineId;
    state.error = null;
    expect((await run()).succeeded).toBe(1);
    expect(state.calls[0].params.lines?.[0].invoice_line_item).toBe(state.stripeLineId);
  });


  for (const change of ['invoice', 'line', 'reason', 'all']) {
    it(`replays identical parameters after ${change} state changes`, async () => {
      const { state, run } = retryFixture();
      expect((await run()).failed).toBe(1);
      if (change === 'invoice' || change === 'all') state.invoice.status = 'paid';
      if (change === 'line' || change === 'all') {
        state.stripeLineId = 'il_changed';
        state.line.amount_cents = 8000;
      }
      if (change !== 'reason' && change !== 'all') state.adjustment.reason_note = 'Sick';
      state.error = null;
      expect((await run()).succeeded).toBe(1);
      expect(state.calls).toHaveLength(2);
      expect(state.calls[1]).toEqual(state.calls[0]);
    });
  }
  it('does not contact Stripe unless the original request is durably saved', async () => {
    const { state, run } = retryFixture();
    state.saveError = true;
    expect((await run()).failed).toBe(1);
    expect(state.calls).toHaveLength(0);
    state.saveError = false;
    state.error = null;
    expect((await run()).succeeded).toBe(1);
    expect(state.calls).toHaveLength(1);
  });

  it('recovers a successful credit after local persistence failed even if obligation changed', async () => {
    const { state, run } = retryFixture();
    state.error = null;
    state.creditSaveError = true;
    expect((await run()).failed).toBe(1);
    state.creditSaveError = false;
    state.invoice.status = 'paid';
    state.obligationCurrent = false;
    expect((await run()).succeeded).toBe(1);
    expect(state.calls).toHaveLength(1);
    expect(state.credits[0].credit_amount_cents).toBeNull();
  });

  it('fails legacy retries with unknown original parameters without sending a new request', async () => {
    const { state, run } = retryFixture();
    state.adjustment.attempt_count = 3;
    expect((await run()).failed).toBe(1);
    expect(state.adjustment.status).toBe('failed');
    expect(state.calls).toHaveLength(0);
  });

  for (
    const error of [
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        message: 'Credit exceeds remaining line amount',
      }),
      new Stripe.errors.StripeIdempotencyError({
        type: 'idempotency_error',
        message: 'Parameters changed',
      }),
    ]
  ) {
    it(`stops retrying terminal ${error.type}`, async () => {
      const { state, run } = retryFixture();
      state.error = error;
      expect((await run()).failed).toBe(1);
      expect(state.adjustment.status).toBe('failed');
      expect((await run()).claimed).toBe(0);
      expect(state.calls).toHaveLength(1);
    });
  }

  for (
    const error of [
      new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'Network failed' }),
      new Stripe.errors.StripeRateLimitError({ type: 'rate_limit_error', message: 'Rate limited' }),
      new Stripe.errors.StripeAPIError({ type: 'api_error', message: 'Internal error' }),
      new Stripe.errors.StripeInvalidRequestError({
        type: 'invalid_request_error',
        code: 'lock_timeout',
        message: 'Busy',
      }),
    ]
  ) {
    it(`preserves safe retries for ${error.type} ${error.code ?? ''}`, async () => {
      const { state, run } = retryFixture();
      state.error = error;
      expect((await run()).failed).toBe(1);
      expect(state.adjustment.status).toBe('retryable');
      expect(state.adjustment.stripe_credit_note_command).not.toBeNull();
    });
  }

  it('does not replay an expired idempotency key when no prior credit can be recovered', async () => {
    const { state, run } = retryFixture();
    await run();
    state.adjustment.stripe_credit_note_requested_at = new Date(Date.now() - 24 * 60 * 60 * 1000)
      .toISOString();
    state.error = null;
    expect((await run()).failed).toBe(1);
    expect(state.adjustment.status).toBe('failed');
    expect(state.calls).toHaveLength(1);
  });
  it('recovers a lost Stripe response even after the key expires without creating another credit', async () => {
    const { state, run } = retryFixture();
    state.error = null;
    state.loseResponse = true;
    expect((await run()).failed).toBe(1);
    state.adjustment.stripe_credit_note_requested_at = new Date(Date.now() - 48 * 60 * 60 * 1000)
      .toISOString();
    state.loseResponse = false;
    state.obligationCurrent = false;
    expect((await run()).succeeded).toBe(1);
    expect(state.calls).toHaveLength(1);
    expect(state.credits[0].stripe_credit_note_id).toBe('cn_1');
  });

  it('does not recreate a previously issued credit that was subsequently voided', async () => {
    const { state, run } = retryFixture();
    state.error = null;
    state.creditSaveError = true;
    await run();
    state.remoteCredits[0].status = 'void';
    state.creditSaveError = false;
    expect((await run()).failed).toBe(1);
    expect(state.adjustment.status).toBe('failed');
    expect(state.calls).toHaveLength(1);
  });
  it('continues opting in other claimed credits when one marker write fails', async () => {
    const { state, run } = retryFixture();
    const second: Record<string, unknown> = {
      ...state.adjustment,
      id: 'adjustment-2',
      sessions_students_id: 'ss-2',
      idempotency_key: 'second-key',
    };
    state.adjustments.push(second);
    state.optInFailureId = 'adjustment-1';
    expect((await run()).failed).toBe(2);
    expect(state.adjustment.stripe_credit_note_request_version).toBeNull();
    expect(second.stripe_credit_note_request_version).toBe(1);
    expect(second.status).toBe('retryable');
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].key).toBe('second-key');
  });
});

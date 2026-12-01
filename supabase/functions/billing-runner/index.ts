import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { serveWithSentry } from '../_shared/sentry.ts';
import type { OperationalMailDiagnostic } from '../../../packages/email/src/operational-mail-diagnostic.ts';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import Stripe from 'npm:stripe@16.6.0';

// Shared helpers
import { calculateAdelaideDateRange, getAdelaideDateString } from './shared/utils.ts';
import {
  getChargeableSessionsStudentsIds,
  getInvoicedSessionsStudentsIds,
  loadBillingInfo,
  loadBillingPricing,
  loadClasses,
  loadPricingOverrides,
  loadStudentEmails,
  loadSubjects,
  loadSubsidies,
} from './shared/data-loading.ts';
import { processStudentInvoicing } from './shared/student-processing.ts';
import { processSessionBillingAdjustments } from './shared/session-billing-adjustments.ts';
import {
  normalizeTargetedAdjustmentIds,
  processTargetedSessionBilling,
} from './shared/targeted-session-billing.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-token',
};

const BILLING_RUNNER_LOCK_NAME = 'billing-runner';
const BILLING_RUNNER_LOCK_TTL_SECONDS = 600;

interface BillingRunnerLockResult {
  acquired: boolean;
  lock_name: string;
  run_id: string;
  acquired_expires_at: string | null;
  holder_run_id: string | null;
  holder_expires_at: string | null;
}

function json(resp: unknown, status = 200) {
  return new Response(JSON.stringify(resp), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders,
    },
  });
}

async function acquireBillingRunnerLock(
  supabase: SupabaseClient,
  runId: string,
): Promise<BillingRunnerLockResult> {
  const { data, error } = await supabase.rpc(
    'try_acquire_billing_runner_lock',
    {
      p_lock_name: BILLING_RUNNER_LOCK_NAME,
      p_run_id: runId,
      p_ttl_seconds: BILLING_RUNNER_LOCK_TTL_SECONDS,
    },
  );

  if (error) {
    throw error;
  }

  const rows = Array.isArray(data)
    ? (data as BillingRunnerLockResult[])
    : data
    ? [data as BillingRunnerLockResult]
    : [];
  const lock = rows[0];
  if (!lock) {
    throw new Error('Billing runner lock RPC returned no result');
  }

  return lock;
}

async function releaseBillingRunnerLock(
  supabase: SupabaseClient,
  runId: string,
): Promise<void> {
  const { error } = await supabase.rpc('release_billing_runner_lock', {
    p_lock_name: BILLING_RUNNER_LOCK_NAME,
    p_run_id: runId,
  });

  if (error) {
    console.error('[billing-runner] Failed to release runner lock:', error);
  }
}

serveWithSentry('billing-runner', async (req: Request, sentry) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')?.trim();
  if (!STRIPE_SECRET_KEY) {
    return json({ error: 'Stripe key not configured' }, 500);
  }

  // Check if using test or live Stripe keys
  const isStripeTestKey = STRIPE_SECRET_KEY.startsWith('sk_test_');
  const isStripeLiveKey = STRIPE_SECRET_KEY.startsWith('sk_live_');

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const billingCronSecret = Deno.env.get('BILLING_CRON_SECRET_KEY')?.trim();

  // Parse request body for date override and batching controls (must be done before auth check to avoid consuming body)
  let dateOverride: string | null = null;
  let cursor: string | null = null;
  let batchLimit: number | null = null;
  let adjustmentsOnly = false;
  let adjustmentIds: string[] = [];
  let requestedAdjustmentIds: unknown;
  let requestBody: Record<string, unknown> | null = null;

  if (req.method === 'POST') {
    try {
      const bodyText = await req.text();
      if (bodyText) {
        requestBody = JSON.parse(bodyText) as Record<string, unknown>;
        dateOverride = (requestBody.date as string | undefined) || null;
        cursor = (requestBody.cursor as string | undefined) || null;
        adjustmentsOnly = requestBody.adjustmentsOnly === true;
        requestedAdjustmentIds = requestBody.adjustmentIds;
        if (requestBody.limit != null) {
          const parsedLimit = Number(requestBody.limit);
          if (!Number.isNaN(parsedLimit) && parsedLimit > 0) {
            batchLimit = parsedLimit;
          }
        }
      }
    } catch {
      // Body parsing failed, continue with defaults
    }
  }

  let isCronJob = false;
  let isAdminUser = false;

  try {
    const authHeader = req.headers.get('authorization');
    const apiKey = req.headers.get('apikey');

    // Check if this is a cron job request using custom cron secret
    // Handle both Bearer token format and direct key comparison
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.substring(7).trim() : authHeader;

    // Authenticate cron jobs using custom secret (more secure and controllable)
    if (
      billingCronSecret &&
      (apiKey === billingCronSecret || bearerToken === billingCronSecret)
    ) {
      isCronJob = true;
    }

    // Allow admin users to call this function (for manual invoicing from admin web)
    // Enabled for both test and live keys (same as billing-single)
    if (isStripeTestKey || isStripeLiveKey) {
      try {
        // Check for admin token in custom header (sent by API route)
        const adminToken = req.headers.get('x-admin-token');
        if (adminToken) {
          const supabase = createClient(supabaseUrl, supabaseServiceKey, {
            auth: { persistSession: false },
          });
          const { data: { user }, error: userError } = await supabase.auth
            .getUser(adminToken);

          if (!userError && user) {
            // Check if user is admin staff
            const { data: staffData } = await supabase
              .from('staff')
              .select('role, status')
              .eq('user_id', user.id)
              .maybeSingle();

            if (
              staffData?.role === 'ADMINSTAFF' && staffData?.status === 'ACTIVE'
            ) {
              isAdminUser = true;
            }
          }
        }
      } catch (err) {
        // Auth check failed, continue with normal flow
        console.error(
          '[billing-runner] Admin token check failed:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    // Only allow cron jobs or admin users
    if (!isCronJob && !isAdminUser) {
      return json(
        {
          error: 'Unauthorized: Billing can only be triggered by cron jobs or admin staff',
        },
        403,
      );
    }
  } catch (authErr: unknown) {
    const msg = authErr instanceof Error ? authErr.message : String(authErr);
    return json({ error: 'Authentication error', message: msg }, 401);
  }

  const stripe = new Stripe(STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' });
  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });
  const resendApiKey = Deno.env.get('RESEND_API_KEY')?.trim();
  const runId = crypto.randomUUID();
  const onUncertainOutcome = (diagnostic: OperationalMailDiagnostic) => {
    sentry.captureException(new Error('Operational mailbox outcome uncertain'), {
      fingerprint: ['billing-runner-operational-mail-uncertain'],
      contexts: {
        operational_mail: {
          phase: diagnostic.phase,
          failure_kind: diagnostic.failure_kind,
          http_status: diagnostic.http_status,
          elapsed_ms: diagnostic.elapsed_ms,
        },
      },
    });
  };
  let lockAcquired = false;
  let startIso = 'unknown';
  let endIso = 'unknown';

  // Default batch size for processing sessions_students rows
  const effectiveBatchLimit = batchLimit && batchLimit > 0
    ? Math.min(batchLimit, 50) // Hard cap to avoid overly large batches
    : 20;

  if (adjustmentsOnly) {
    const normalizedAdjustmentIds = normalizeTargetedAdjustmentIds(requestedAdjustmentIds);
    if (!normalizedAdjustmentIds) {
      return json({ error: 'adjustmentIds must contain between 1 and 100 UUIDs' }, 400);
    }
    adjustmentIds = normalizedAdjustmentIds;
  }

  try {
    const lock = await acquireBillingRunnerLock(supabase, runId);
    if (!lock.acquired) {
      return json({
        ok: true,
        skipped: true,
        reason: 'billing_runner_locked',
        runId,
        holderRunId: lock.holder_run_id,
        holderExpiresAt: lock.holder_expires_at,
        message: 'Billing runner is already active; skipping this invocation.',
      });
    }
    lockAcquired = true;

    if (adjustmentsOnly) {
      // A successful credit can make an already-due dependent replacement
      // claimable, so make bounded passes over only the command's adjustment IDs.
      const adjustmentResult = await processTargetedSessionBilling(
        adjustmentIds,
        () => processSessionBillingAdjustments({
          supabase,
          stripe,
          isStripeTestKey,
          isStripeLiveKey,
          resendApiKey,
          adjustmentIds,
          limit: adjustmentIds.length,
          onUncertainOutcome,
        }),
      );

      return json({
        ok: true,
        adjustmentsOnly: true,
        adjustments: adjustmentResult,
      });
    }

    const adjustmentResult = await processSessionBillingAdjustments({
      supabase,
      stripe,
      isStripeTestKey,
      isStripeLiveKey,
      resendApiKey,
      onUncertainOutcome,
    });
    if (adjustmentResult.claimed > 0) {
      console.log(
        '[billing-runner] Session billing adjustments:',
        adjustmentResult,
      );
    }

    // Determine date range: use override if provided, otherwise tomorrow (production)
    let targetDate: Date;
    if (dateOverride) {
      // Parse date string as UTC date (YYYY-MM-DD format)
      // This ensures we're working with the correct date regardless of server timezone
      const [year, month, day] = dateOverride.split('-').map(Number);
      targetDate = new Date(Date.UTC(year, month - 1, day));
    } else {
      // Production mode: process tomorrow's sessions
      const tomorrow = new Date();
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      targetDate = tomorrow;
    }

    ({ startIso, endIso } = calculateAdelaideDateRange(targetDate));
    // Adelaide calendar date for this batch (matches billing-single invoice_date semantics)
    const invoiceDate = getAdelaideDateString(startIso);

    // Find billable sessions for target date (filter by billing_type IS NOT NULL)
    const { data: sessions, error: sessErr } = await supabase
      .from('sessions')
      .select('id, start_at, end_at, subject_id, class_id, billing_type')
      .gte('start_at', startIso)
      .lte('start_at', endIso)
      .not('billing_type', 'is', null)
      .eq('status', 'ACTIVE')
      .is('calendar_tombstone_until', null);
    if (sessErr) throw sessErr;

    if (!sessions?.length) {
      return json({
        ok: true,
        processed: 0,
        invoicesCreated: 0,
        dateRange: { start: startIso, end: endIso },
        message: `No billable sessions found for ${dateOverride ? `date ${invoiceDate}` : 'tomorrow'}`,
      });
    }

    // Load attending students
    const sessionIds = sessions.map((s: { id: string }) => s.id);
    const { data: ssRows, error: ssErr } = await supabase
      .from('sessions_students')
      .select('id, session_id, student_id, planned_absence, is_credited, is_rescheduled')
      .in('session_id', sessionIds);
    if (ssErr) throw ssErr;

    const ssIdsForDate = (ssRows ?? []).map((row: { id: string }) => row.id);
    const chargeableSessionsStudentsIds = await getChargeableSessionsStudentsIds(
      supabase,
      ssIdsForDate,
    );
    const { data: controlledAdjustments, error: controlledAdjustmentsError } = ssIdsForDate.length > 0
      ? await supabase
        .from('session_billing_adjustments')
        .select('sessions_students_id')
        .in('sessions_students_id', ssIdsForDate)
        .in('status', ['pending', 'processing', 'retryable', 'failed'])
      : { data: [], error: null };
    if (controlledAdjustmentsError) throw controlledAdjustmentsError;
    const adjustmentControlledIds = new Set(
      (controlledAdjustments ?? []).map((
        row: { sessions_students_id: string },
      ) => row.sessions_students_id),
    );

    // *** NEW: Check which sessions_students_ids are already invoiced (session-level idempotency) ***
    const sessionsStudentsIds = (ssRows || [])
      .filter((row: {
        planned_absence?: boolean;
        is_credited?: boolean;
        is_rescheduled?: boolean;
        id: string;
      }) =>
        (!row.planned_absence || (!row.is_credited && !row.is_rescheduled)) &&
        chargeableSessionsStudentsIds.has(row.id) &&
        !adjustmentControlledIds.has(row.id)
      )
      .map((row: { id: string }) => row.id);
    const invoicedSessionsStudentsIds = await getInvoicedSessionsStudentsIds(
      supabase,
      sessionsStudentsIds,
    );

    // Filter out already-invoiced sessions
    const uninvoicedSsRows = (ssRows || []).filter(
      (row: {
        planned_absence?: boolean;
        is_credited?: boolean;
        is_rescheduled?: boolean;
        id: string;
      }) =>
        (!row.planned_absence || (!row.is_credited && !row.is_rescheduled)) &&
        chargeableSessionsStudentsIds.has(row.id) &&
        !adjustmentControlledIds.has(row.id) &&
        !invoicedSessionsStudentsIds.has(row.id),
    );

    if (uninvoicedSsRows.length === 0) {
      return json({
        ok: true,
        processed: 0,
        invoicesCreated: 0,
        dateRange: { start: startIso, end: endIso },
        message: `No uninvoiced sessions found for ${dateOverride ? `date ${invoiceDate}` : 'tomorrow'}`,
      });
    }

    // Sort uninvoiced rows deterministically and apply cursor-based pagination
    const sortedUninvoiced = [...uninvoicedSsRows].sort((a, b) => {
      if (a.id === b.id) return 0;
      return a.id < b.id ? -1 : 1;
    });

    const pagedUninvoiced = cursor ? sortedUninvoiced.filter((row) => row.id > cursor!) : sortedUninvoiced;

    const batchRows = pagedUninvoiced.slice(0, effectiveBatchLimit);
    const hasMore = pagedUninvoiced.length > effectiveBatchLimit;

    if (batchRows.length === 0) {
      return json({
        ok: true,
        processed: 0,
        invoicesCreated: 0,
        dateRange: { start: startIso, end: endIso },
        message: `No uninvoiced sessions found for ${dateOverride ? `date ${invoiceDate}` : 'tomorrow'} after cursor`,
      });
    }

    // Get unique session IDs from uninvoiced sessions
    const uninvoicedSessionIds = Array.from(
      new Set(
        uninvoicedSsRows.map((row: { session_id: string }) => row.session_id),
      ),
    );
    const uninvoicedSessions = sessions.filter((s: { id: string }) => uninvoicedSessionIds.includes(s.id));

    // Load billing pricing tables
    const pricingByBillingType = await loadBillingPricing(supabase);

    // Load subject pricing overrides
    const subjectIds = Array.from(
      new Set(
        uninvoicedSessions.map((s: { subject_id?: string | null }) => s.subject_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const { overridesBySubjectAndBilling, pricingOverrides } = await loadPricingOverrides(
      supabase,
      subjectIds,
    );

    // Load subjects for display names
    const loadedSubjects = await loadSubjects(supabase, subjectIds);
    const subjectById = Object.fromEntries(
      Object.entries(loadedSubjects).map(([id, subject]) => [id, {
        name: subject.name ?? undefined,
        curriculum: subject.curriculum ?? undefined,
        year_level: subject.year_level ?? undefined,
      }]),
    );

    // Load classes for class name display
    const classIds = Array.from(
      new Set(
        uninvoicedSessions.map((s: { class_id?: string | null }) => s.class_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const classById = await loadClasses(supabase, classIds);

    // Load billing info with default payment method
    const billingByStudent = await loadBillingInfo(supabase);

    // Load student and parent emails
    const { parentEmailsByStudent, studentEmailById } = await loadStudentEmails(
      supabase,
    );

    // Load subsidies
    const subsidies = await loadSubsidies(supabase);

    const invoicesCreated: string[] = [];
    const errors: string[] = [];
    const failedSessionsStudentsIds: string[] = [];

    // Process each session individually (same as billing-single) for the current batch
    for (const row of batchRows) {
      const session = uninvoicedSessions.find((s: { id: string }) => s.id === row.session_id);
      if (!session) continue;

      const subject = session.subject_id ? subjectById[session.subject_id] : null;
      if (!subject) continue;

      // Adelaide billing day (matches billing-single); aligns Stripe metadata + DB invoice_date + idempotency keys
      const sessionInvoiceDate = getAdelaideDateString(session.start_at);
      const sessionDate = new Date(session.start_at); // instant — used for subsidy / pricing effective dates

      // Prepare session data in the format expected by processStudentInvoicing
      const studentSessions = [
        {
          session,
          subject: { long_name: subject.name, short_name: subject.name },
          sessions_students_id: row.id,
          student_id: row.student_id,
        },
      ];

      const result = await processStudentInvoicing({
        allowPartialReservation: true,
        supabase,
        stripe,
        studentId: row.student_id,
        studentSessions,
        invoiceDate: sessionInvoiceDate,
        targetDate: sessionDate,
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
      });

      if (result.invoiceId) {
        invoicesCreated.push(result.invoiceId);
      }
      if (result.error) {
        errors.push(result.error);
        failedSessionsStudentsIds.push(row.id);

        // Persist failure to billing_runner_logs for investigation
        const { error: logError } = await supabase.from('billing_runner_logs')
          .insert({
            run_id: runId,
            sessions_students_id: row.id,
            student_id: row.student_id,
            session_id: row.session_id,
            invoice_date: sessionInvoiceDate,
            error_type: 'invoicing',
            error_message: result.error,
          });
        if (logError) {
          console.error(
            '[billing-runner] Failed to log error to billing_runner_logs:',
            logError,
          );
        }
      }
    }

    return json({
      ok: true,
      invoicesCreated: invoicesCreated.length,
      failedCount: failedSessionsStudentsIds.length,
      failedSessionsStudentsIds: failedSessionsStudentsIds.length > 0 ? failedSessionsStudentsIds : undefined,
      runId,
      errors: errors.length > 0 ? errors : undefined,
      stripeKeyType: isStripeTestKey ? 'test' : isStripeLiveKey ? 'live' : 'unknown',
      dateRange: { start: startIso, end: endIso },
      processed: batchRows.length,
      hasMore,
      nextCursor: hasMore ? batchRows[batchRows.length - 1]?.id : null,
      message: `Created ${invoicesCreated.length} invoices${
        failedSessionsStudentsIds.length > 0 ? `, ${failedSessionsStudentsIds.length} failed` : ''
      }${isStripeTestKey ? ' (using Stripe test keys)' : isStripeLiveKey ? ' (using Stripe live keys)' : ''}`,
    });
  } catch (e: unknown) {
    sentry.captureException(e);
    const err = e instanceof Error ? e : new Error(String(e));
    console.error('[billing-runner] Unexpected error:', err.message);
    if (err.stack) {
      console.error('[billing-runner] Stack trace:', err.stack);
    }
    return json(
      {
        error: 'internal_server_error',
        message: err.message || String(e),
        dateRange: { start: startIso || 'unknown', end: endIso || 'unknown' },
      },
      500,
    );
  } finally {
    if (lockAcquired) {
      await releaseBillingRunnerLock(supabase, runId);
    }
  }
});

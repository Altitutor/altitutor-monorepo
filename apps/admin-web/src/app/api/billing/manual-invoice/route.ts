import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { z } from 'zod';
import { captureApiError } from '@/lib/sentry/capture-api-error';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { supabaseAdmin } from '@/shared/lib/supabase/server/admin';
import { manualInvoiceRequest } from '@/features/billing/manual-invoice';
import { supportsStripePaymentPlans } from '@/features/billing/server/stripe-payment-plans';
import {
  issueManualInvoice,
  loadManualInvoiceRecipientEmails,
  ManualInvoiceConflict,
} from '@/features/billing/server/manual-invoice';

async function activeAdminStaffId() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return null;
  const { data: staff, error } = await client.from('staff').select('id')
    .eq('user_id', user.id).eq('role', 'ADMINSTAFF').eq('status', 'ACTIVE').maybeSingle();
  if (error) throw error;
  return staff?.id ?? null;
}

async function loadAvailableSessions(studentId: string) {
  if (!supabaseAdmin) throw new Error('Billing database access is unavailable');
  const sessions = [];
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await supabaseAdmin.rpc('get_manual_invoice_sessions', {
      p_student_id: studentId,
    }).range(offset, offset + 249);
    if (error) throw error;
    sessions.push(...data);
    if (data.length < 250) return sessions;
  }
}

export async function GET(request: NextRequest) {
  try {
    if (!await activeAdminStaffId()) return NextResponse.json({ error: 'Admin access required.' }, { status: 403 });
    if (!supabaseAdmin) throw new Error('Billing database access is unavailable');
    const student = z.guid().safeParse(request.nextUrl.searchParams.get('studentId'));
    if (!student.success) return NextResponse.json({ error: 'Select a student.' }, { status: 400 });

    const [billing, paymentMethod, sessions] = await Promise.all([
      supabaseAdmin.from('students_billing').select('stripe_customer_id, invoice_email_to_student, invoice_email_to_parents')
        .eq('student_id', student.data).maybeSingle(),
      supabaseAdmin.from('student_payment_methods').select('stripe_payment_method_id, card_brand, card_last4')
        .eq('student_id', student.data).eq('is_default', true).maybeSingle(),
      loadAvailableSessions(student.data),
    ]);
    if (billing.error || paymentMethod.error) throw billing.error ?? paymentMethod.error;
    const to = billing.data
      ? await loadManualInvoiceRecipientEmails(supabaseAdmin, student.data, billing.data)
      : [];
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
    const installmentsAvailable = stripeKey
      ? await supportsStripePaymentPlans(new Stripe(stripeKey, { maxNetworkRetries: 0, timeout: 3000 })).catch(() => false)
      : false;
    return NextResponse.json({
      linked: Boolean(billing.data?.stripe_customer_id), paymentMethod: paymentMethod.data, to, sessions, installmentsAvailable,
    });
  } catch (error) {
    captureApiError(error, '/api/billing/manual-invoice');
    return NextResponse.json({ error: 'Could not load the student’s billing details.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const body: unknown = await request.json().catch(() => null);
  const parsed = manualInvoiceRequest.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the invoice details.' }, { status: 400 });
  }
  try {
    const actor = await activeAdminStaffId();
    if (!actor) return NextResponse.json({ error: 'Admin access required.' }, { status: 403 });
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    if (!supabaseAdmin || !key) throw new Error('Invoice issuance is not configured');
    const { data: billing, error } = await supabaseAdmin.from('students_billing')
      .select('stripe_customer_id, invoice_email_to_student, invoice_email_to_parents')
      .eq('student_id', parsed.data.studentId).maybeSingle();
    if (error) throw error;
    if (!billing?.stripe_customer_id) {
      return NextResponse.json({ error: 'Link the student to their Stripe billing customer first.' }, { status: 409 });
    }
    const existing = await supabaseAdmin.from('manual_invoice_operations').select('id, cancelled_at')
      .eq('id', parsed.data.id).eq('actor_staff_id', actor).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data?.cancelled_at) {
      return NextResponse.json({
        error: 'Stripe cancelled this invoice. Review this draft before issuing again.',
        operationCancelled: true,
      }, { status: 409 });
    }
    if (!existing.data) {
      const currentRecipients = await loadManualInvoiceRecipientEmails(supabaseAdmin, parsed.data.studentId, billing);
      if (JSON.stringify(currentRecipients) !== JSON.stringify(parsed.data.to)) {
        return NextResponse.json({ error: 'Billing recipients changed. Review the updated invoice recipients.' }, { status: 409 });
      }
    }
    const stripe = new Stripe(key, { apiVersion: '2025-12-15.clover', maxNetworkRetries: 2 });
    return NextResponse.json(await issueManualInvoice(supabaseAdmin, stripe, parsed.data, actor, billing));
  } catch (error) {
    if (error instanceof ManualInvoiceConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    captureApiError(error, '/api/billing/manual-invoice');
    return NextResponse.json({
      error: 'Stripe issuance needs verification. Retry this same request to check its outcome.',
    }, { status: 502 });
  }
}

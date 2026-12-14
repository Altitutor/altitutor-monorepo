import Link from 'next/link';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { stripeInvoiceDashboardUrl } from '@/shared/utils/stripe-dashboard-urls';
import { captureApiError } from '@/lib/sentry/capture-api-error';

export async function ManualInvoiceReview() {
  const db = await createClient();
  const manualReview = await db.from('vadmin_manual_invoice_review')
    .select('id, student_id, stripe_invoice_id, invoice_id', { count: 'exact' })
    .order('created_at', { ascending: false }).limit(10);
  if (manualReview.error) captureApiError(manualReview.error, '/billing/invoices');

  const pending = manualReview.data ?? [];
  if (pending.length === 0) return null;

  return (
    <details className="mx-4 mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Manual invoice requests to review ({manualReview.count})</summary>
      <p className="mt-2 text-muted-foreground">
        Check whether Stripe issued or charged the invoice and whether the email was sent. Deleting an abandoned Stripe draft lets reconciliation release its sessions.
      </p>
      <ul className="mt-2 space-y-1">
        {pending.map((operation) => (
          <li key={operation.id}>
            <Link className="underline" href={`/students/${operation.student_id}`}>Student</Link>
            {' · '}{operation.id}{' · '}
            {operation.invoice_id && (
              <><Link className="underline" href={`/invoices/${operation.invoice_id}`}>Review issued invoice</Link>{' · '}</>
            )}
            {operation.stripe_invoice_id ? (
              <a className="underline" href={stripeInvoiceDashboardUrl(operation.stripe_invoice_id)} target="_blank" rel="noreferrer">
                Open in Stripe
              </a>
            ) : 'Waiting for Stripe reconciliation'}
          </li>
        ))}
      </ul>
    </details>
  );
}

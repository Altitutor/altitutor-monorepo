import Link from 'next/link';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { stripeInvoiceDashboardUrl } from '@/shared/utils/stripe-dashboard-urls';
import { captureApiError } from '@/lib/sentry/capture-api-error';

export async function DashboardInvoiceReview() {
  const db = await createClient();
  const [dashboardReview, manualReview] = await Promise.all([
    db.from('stripe_dashboard_invoice_ownership')
      .select('stripe_invoice_id, stripe_customer_id, review_reason', { count: 'exact' })
      .not('review_reason', 'is', null).order('observed_at', { ascending: false }).limit(10),
    db.from('vadmin_manual_invoice_review')
      .select('id, student_id, stripe_invoice_id, invoice_id', { count: 'exact' })
      .order('created_at', { ascending: false }).limit(10),
  ]);
  if (dashboardReview.error || manualReview.error) {
    captureApiError(dashboardReview.error ?? manualReview.error, '/billing/invoices');
  }

  const dashboardInvoices = dashboardReview.data ?? [];
  const pending = manualReview.data ?? [];
  return (
    <>
      {dashboardInvoices.length > 0 && (
        <details className="mx-4 mb-4 rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Stripe invoices to review ({dashboardReview.count})</summary>
          <p className="mt-2 text-muted-foreground">
            Verify the customer in <Link className="underline" href="/settings/stripe-sync">Stripe Sync</Link>. Mapped invoices are retried during nightly reconciliation.
          </p>
          <ul className="mt-2 space-y-1">
            {dashboardInvoices.map((review) => (
              <li key={review.stripe_invoice_id}>
                <a className="underline" href={stripeInvoiceDashboardUrl(review.stripe_invoice_id)} target="_blank" rel="noreferrer">
                  {review.stripe_invoice_id}
                </a>
                {' · '}{review.stripe_customer_id}{' · '}
                {review.review_reason === 'conflicting_student' ? 'Customer mapping conflicts with the existing invoice' : 'Customer has no student mapping'}
              </li>
            ))}
          </ul>
          {(dashboardReview.count ?? 0) > dashboardInvoices.length && <p className="mt-2 text-muted-foreground">Showing the {dashboardInvoices.length} most recently observed.</p>}
        </details>
      )}
      {pending.length > 0 && (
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
      )}
    </>
  );
}

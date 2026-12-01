import Link from 'next/link';
import { createClient } from '@/shared/lib/supabase/server-ssr';
import { stripeInvoiceDashboardUrl } from '@/shared/utils/stripe-dashboard-urls';
import { captureApiError } from '@/lib/sentry/capture-api-error';

export async function DashboardInvoiceReview() {
  const db = await createClient();
  const { data: reviews, count, error } = await db
    .from('stripe_dashboard_invoice_ownership')
    .select('stripe_invoice_id, stripe_customer_id, review_reason', { count: 'exact' })
    .not('review_reason', 'is', null)
    .order('observed_at', { ascending: false })
    .limit(10);
  if (error) {
    captureApiError(error, '/billing/invoices');
    return null;
  }
  if (!reviews.length) return null;

  return (
    <details className="mx-4 mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Stripe invoices to review ({count})</summary>
      <p className="mt-2 text-muted-foreground">
        Verify the customer in <Link className="underline" href="/settings/stripe-sync">Stripe Sync</Link>. Mapped invoices are retried during nightly reconciliation.
      </p>
      <ul className="mt-2 space-y-1">
        {reviews.map((review) => (
          <li key={review.stripe_invoice_id}>
            <a className="underline" href={stripeInvoiceDashboardUrl(review.stripe_invoice_id)} target="_blank" rel="noreferrer">
              {review.stripe_invoice_id}
            </a>
            {' · '}{review.stripe_customer_id}{' · '}
            {review.review_reason === 'conflicting_student' ? 'Customer mapping conflicts with the existing invoice' : 'Customer has no student mapping'}
          </li>
        ))}
      </ul>
      {(count ?? 0) > reviews.length && <p className="mt-2 text-muted-foreground">Showing the {reviews.length} most recently observed.</p>}
    </details>
  );
}

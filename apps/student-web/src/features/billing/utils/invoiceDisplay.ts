import { applyCustomerBalanceToFutureCharge } from "@altitutor/shared";

export function formatAmount(cents: number | null): string {
  if (cents === null) return '-';
  return `$${(cents / 100).toFixed(2)}`;
}

export function getFutureInvoicePayment({
  fullAmountCents,
  priorChargeCents,
  invoiceCurrency,
  creditBalanceCents,
  creditCurrency,
  isFirstInCurrency,
}: {
  fullAmountCents: number;
  priorChargeCents: number;
  invoiceCurrency: string;
  creditBalanceCents: number;
  creditCurrency: string;
  isFirstInCurrency: boolean;
}): { creditAppliedCents: number; balanceAddedCents: number; payableCents: number } {
  return applyCustomerBalanceToFutureCharge({
    fullAmountCents,
    priorChargeCents,
    invoiceCurrency,
    customerBalanceCents: creditBalanceCents,
    customerBalanceCurrency: creditCurrency,
    isFirstInCurrency,
  });
}

export function getAdelaideTodayIsoDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Adelaide',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) return '';
  return `${year}-${month}-${day}`;
}

export function isInvoiceOverdue(invoice: {
  status: string | null;
  paid_at: string | null;
  invoice_date: string | null;
  billing_source?: string | null;
  stripe_due_on?: string | null;
}): boolean {
  if (invoice.status !== 'open') return false;
  if (invoice.paid_at) return false;
  const dueOn = invoice.billing_source === 'stripe_dashboard' || invoice.billing_source === 'admin_manual'
    ? invoice.stripe_due_on : invoice.invoice_date;
  if (!dueOn) return false;
  const todayAdelaide = getAdelaideTodayIsoDate();
  if (!todayAdelaide) return false;
  return dueOn < todayAdelaide;
}

export function getInvoiceTotalAmount(invoice: {
  total_charges_cents: number | null;
  total_subsidies_cents: number | null;
  amount_due_cents: number | null;
  billing_source?: string | null;
  total_cents?: number | null;
}): number | null {
  if (invoice.billing_source === 'stripe_dashboard' || invoice.billing_source === 'admin_manual') {
    return invoice.total_cents ?? invoice.amount_due_cents;
  }
  if (invoice.total_charges_cents != null) {
    const subsidies = invoice.total_subsidies_cents ?? 0;
    return invoice.total_charges_cents - subsidies;
  }
  return invoice.amount_due_cents;
}

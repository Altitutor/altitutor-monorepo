'use client';

import Link from 'next/link';
import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { formatCurrency } from '@/shared/utils/pricing';
import { useAbsenceFinancialEvidence } from '../hooks/useIndependentAbsenceData';
import { openAdminInvoiceModal } from '../utils/openAdminInvoiceModal';

export function AbsenceInvoiceEffect({
  assignmentId, attended, cleared = false, previousReplacement = false, replacement = false,
}: {
  assignmentId: string;
  attended: boolean;
  cleared?: boolean;
  previousReplacement?: boolean;
  replacement?: boolean;
}) {
  const query = useAbsenceFinancialEvidence([assignmentId]);
  const evidence = query.data?.[assignmentId];
  if (query.isError) return <span className="text-xs text-muted-foreground">Invoice effect unavailable</span>;
  if (!evidence) return <span className="text-xs text-muted-foreground">Loading invoice effect…</span>;
  if (!evidence.treatment && !cleared && !previousReplacement && !replacement) return null;
  if (evidence.adjustment?.status === 'failed') {
    return <Link className="text-xs underline" href="/billing/adjustments">Billing needs review</Link>;
  }
  if (evidence.adjustment) {
    return <span className="text-xs text-muted-foreground">
      {evidence.adjustment.kind === 'session_charge' && evidence.adjustment.status === 'pending' ? 'Billing scheduled' : 'Billing queued'}
    </span>;
  }
  const { invoice, line, credit, treatment } = evidence;
  const documentLabel = credit ? 'View credit note' : line?.line_kind === 'restoration_charge' ? 'View restoration invoice' : undefined;
  const invoiceLabel = documentLabel ?? (replacement && invoice ? invoice.stripe_invoice_number || 'View replacement invoice' : undefined);
  if (invoiceLabel && invoice) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <EntityActionChip entityType="invoice" entityId={invoice.id} label={invoiceLabel} onClick={() => openAdminInvoiceModal(invoice.id)} />
        <span>{formatCurrency(credit?.amount_cents ?? line?.amount_cents ?? 0, invoice.currency)}</span>
      </div>
    );
  }
  return <span className="text-xs text-muted-foreground">
    {replacement ? 'Replacement follows normal session billing' : previousReplacement ? (attended ? 'Attended replacement retained' : 'Previous replacement removed without a new invoice adjustment') :
      cleared ? 'Original session returned to normal billing' : attended && treatment === 'credit' ? 'Original payable · attended' :
      treatment === 'charge' ? 'Original charge retained' :
      invoice ? 'No credit note recorded' : 'Original charge skipped'}
  </span>;
}

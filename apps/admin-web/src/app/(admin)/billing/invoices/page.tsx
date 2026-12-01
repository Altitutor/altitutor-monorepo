import { DashboardInvoiceReview } from '@/features/billing/components/DashboardInvoiceReview';
import { InvoicesTable } from '@/features/billing/components/InvoicesTable';
import { ManualInvoiceDialog } from '@/features/billing/components/ManualInvoiceDialog';

export default function Page() {
  return (
    <>
      <ManualInvoiceDialog />
      <DashboardInvoiceReview />
      <InvoicesTable />
    </>
  );
}

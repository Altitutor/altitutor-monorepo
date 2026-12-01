import { InvoicesTable } from '@/features/billing/components/InvoicesTable';
import { ManualInvoiceDialog } from '@/features/billing/components/ManualInvoiceDialog';

export default function Page() {
  return (
    <>
      <ManualInvoiceDialog />
      <InvoicesTable />
    </>
  );
}

import { DashboardInvoiceReview } from '@/features/stripe-sync/components/DashboardInvoiceReview';
import { StripeSyncStudents } from '@/features/stripe-sync/components/StripeSyncStudents';
import { SettingsPageHeader } from '@/shared/components';

export default function StripeSyncPage() {
  return (
    <div className="p-6">
      <SettingsPageHeader title="Stripe Sync" />
      <DashboardInvoiceReview />
      <StripeSyncStudents />
    </div>
  );
}

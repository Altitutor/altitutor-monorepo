import { VenueTimezoneSettings } from '@/features/scheduling/components/VenueTimezoneSettings';
import { SettingsPageHeader } from '@/shared/components';

export default function SchedulingSettingsPage() {
  return (
    <div className="space-y-6 p-6">
      <SettingsPageHeader title="Scheduling" />
      <VenueTimezoneSettings />
    </div>
  );
}

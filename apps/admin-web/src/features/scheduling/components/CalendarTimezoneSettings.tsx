'use client';

import { useQueryClient } from '@tanstack/react-query';
import { calendarTimezoneQueryKey, updateCalendarTimezone, useCalendarTimezone } from '../hooks/useCalendarTimezone';
import { TimezoneSettingForm } from './TimezoneSettingForm';

export function CalendarTimezoneSettings() {
  const queryClient = useQueryClient();
  const { data: current, isPending, isError } = useCalendarTimezone();

  if (isPending) return <p role="status">Loading your calendar settings…</p>;
  if (isError) return <p role="alert">Unable to load your calendar settings. Reload the page to try again.</p>;

  return (
    <TimezoneSettingForm
      current={current}
      label="Your calendar timezone"
      description="Show scheduled events in your preferred timezone in Admin."
      saveLabel="Save calendar timezone"
      successMessage="Calendar timezone saved."
      allowVenueDefault
      onSave={async (timezone) => {
        const saved = await updateCalendarTimezone(timezone);
        queryClient.setQueryData(calendarTimezoneQueryKey, saved);
      }}
    />
  );
}

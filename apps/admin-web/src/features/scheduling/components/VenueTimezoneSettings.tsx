'use client';

import { useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { useVenueTimezone, venueTimezoneQueryKey } from '../hooks/useVenueTimezone';
import { calendarTimezoneQueryKey, TimezoneSettingForm, updateCalendarTimezonesCache } from '@altitutor/ui';

export function VenueTimezoneSettings() {
  const queryClient = useQueryClient();
  const { data: current, isPending, isError } = useVenueTimezone();

  if (isPending) return <p role="status">Loading the venue timezone…</p>;
  if (isError) return <p role="alert">Unable to load the venue timezone. Reload the page to try again.</p>;

  const saveTimezone = async (timezone: string | null) => {
    if (!timezone) throw new Error('Choose a venue timezone.');
    const { data, error } = await getSupabaseClient()
      .from('scheduling_settings')
      .update({ venue_timezone: timezone })
      .eq('singleton', true)
      .select('venue_timezone')
      .single();

    if (error) {
      throw new Error(error.code === '23514'
        ? 'This timezone is unavailable. Choose a different timezone.'
        : 'Unable to save the venue timezone.');
    }
    queryClient.setQueryData(venueTimezoneQueryKey, data.venue_timezone);
    const venueTimezone = data.venue_timezone;
    if (venueTimezone) queryClient.setQueryData(calendarTimezoneQueryKey,
      (cached: Parameters<typeof updateCalendarTimezonesCache>[0]) => updateCalendarTimezonesCache(cached, { venueTimezone }));
  };

  return (
    <TimezoneSettingForm
      current={current}
      label="Venue timezone"
      description="The default timezone for new schedules and portal calendars."
      saveLabel="Save venue timezone"
      successMessage="Venue timezone saved."
      onSave={saveTimezone}
    />
  );
}

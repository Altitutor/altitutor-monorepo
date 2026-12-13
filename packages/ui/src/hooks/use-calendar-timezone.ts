import { DEFAULT_VENUE_TIMEZONE } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';

export const calendarTimezoneQueryKey = ['scheduling', 'calendar-timezone'] as const;

export async function updateCalendarTimezone(calendarTimezone: string | null) {
  const response = await fetch('/api/scheduling/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ calendarTimezone }),
  });

  const data: { error?: string; calendarTimezone: string | null } = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Unable to save the calendar timezone.');
  return data.calendarTimezone;
}

type CalendarPreferences = {
  calendarTimezone: string | null;
  venueTimezone: string;
};

async function loadCalendarTimezones(): Promise<CalendarPreferences> {
  const response = await fetch('/api/scheduling/preferences');
  if (!response.ok) throw new Error('Unable to load the calendar timezone.');
  return response.json() as Promise<CalendarPreferences>;
}

export function useCalendarTimezone(enabled = true) {
  return useQuery({
    queryKey: calendarTimezoneQueryKey,
    enabled,
    queryFn: loadCalendarTimezones,
    select: (data) => data.calendarTimezone,
  });
}

export function useCalendarTimezones(enabled = true) {
  const query = useQuery({
    queryKey: calendarTimezoneQueryKey,
    queryFn: loadCalendarTimezones,
    enabled,
  });
  const venueTimezone = query.data?.venueTimezone ?? DEFAULT_VENUE_TIMEZONE;
  return {
    timezone: query.data?.calendarTimezone ?? venueTimezone,
    venueTimezone,
    ready: Boolean(query.data?.venueTimezone),
    isError: query.isError,
    retry: query.refetch,
  };
}

export function updateCalendarTimezonesCache(
  data: CalendarPreferences | undefined,
  changes: Partial<CalendarPreferences>,
): CalendarPreferences | undefined {
  return data ? { ...data, ...changes } : undefined;
}

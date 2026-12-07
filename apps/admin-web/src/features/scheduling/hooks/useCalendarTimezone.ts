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

export function useCalendarTimezone(enabled = true) {
  return useQuery({
    queryKey: calendarTimezoneQueryKey,
    enabled,
    queryFn: async () => {
      const response = await fetch('/api/scheduling/preferences');
      if (!response.ok) throw new Error('Unable to load the calendar timezone.');

      const data: { calendarTimezone: string | null } = await response.json();
      return data.calendarTimezone;
    },
  });
}

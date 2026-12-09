import { DEFAULT_VENUE_TIMEZONE } from '@altitutor/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { tutorWebJson } from '@/lib/tutor-web';
import { useAuth } from '@/providers/auth-provider';

type SchedulingPreferences = { calendarTimezone: string | null; venueTimezone?: string };

async function preferences(userId: string, calendarTimezone?: string | null) {
  return tutorWebJson<SchedulingPreferences>(
    '/api/scheduling/preferences',
    calendarTimezone === undefined ? 'GET' : 'PUT',
    calendarTimezone === undefined ? undefined : { calendarTimezone },
    userId,
  );
}

export function useSchedulingTimezones() {
  const userId = useAuth().session?.user.id;
  const query = useQuery({
    queryKey: ['scheduling-timezones', userId],
    queryFn: () => preferences(userId!),
    enabled: Boolean(userId),
  });
  const venueTimezone = query.data?.venueTimezone ?? DEFAULT_VENUE_TIMEZONE;
  return {
    query,
    timezone: query.data?.calendarTimezone ?? venueTimezone,
    venueTimezone,
  };
}

export function useUpdateSchedulingTimezone() {
  const userId = useAuth().session?.user.id;
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (calendarTimezone: string | null) => {
      if (!userId) throw new Error('Sign in to continue.');
      return preferences(userId, calendarTimezone);
    },
    onSuccess: ({ calendarTimezone }) => {
      queries.setQueryData<SchedulingPreferences>(['scheduling-timezones', userId], (prior) =>
        prior ? { ...prior, calendarTimezone } : prior,
      );
      void queries.invalidateQueries({ queryKey: ['scheduling-timezones', userId] });
    },
  });
}

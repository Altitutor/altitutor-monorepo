import { DEFAULT_VENUE_TIMEZONE } from '@altitutor/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { studentWebUrl } from '@/lib/student-web';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';

type SchedulingPreferences = { calendarTimezone: string | null; venueTimezone?: string };

async function preferences(userId: string, calendarTimezone?: string | null): Promise<SchedulingPreferences> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session?.user.id !== userId) throw new Error('Sign in to continue.');
  const writing = calendarTimezone !== undefined;
  const response = await fetch(studentWebUrl('/api/scheduling/preferences'), {
    method: writing ? 'PUT' : 'GET',
    headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
    body: writing ? JSON.stringify({ calendarTimezone }) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json().catch(() => null) as (SchedulingPreferences & { error?: string }) | null;
  if (!response.ok || !result) throw new Error(result?.error ?? 'Calendar timezone settings are unavailable.');
  return result;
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

import { useQuery } from '@tanstack/react-query';
import { getSupabaseClient } from '@/shared/lib/supabase/client';

export const venueTimezoneQueryKey = ['scheduling', 'venue-timezone'] as const;

export function useVenueTimezone(enabled = true) {
  return useQuery({
    queryKey: venueTimezoneQueryKey,
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from('vscheduling_venue_timezone')
        .select('venue_timezone')
        .single();

      if (error || !data.venue_timezone) throw new Error('Unable to load the venue timezone.');
      return data.venue_timezone;
    },
  });
}

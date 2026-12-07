import { useQuery } from '@tanstack/react-query';
import { getSupabaseClient } from '@/shared/lib/supabase/client';

export function useBookingVenueTimezone() {
  return useQuery({
    queryKey: ['booking-settings', 'venue-timezone'],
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

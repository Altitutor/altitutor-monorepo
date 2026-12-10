import { useQuery } from '@tanstack/react-query';
import { availabilityApi, type GetAvailableSlotsParams } from '../api/availability';
import { splitDateRangeIntoWindows } from '../lib/availability-range';

export function availableSlotsQueryKey(sessionType: GetAvailableSlotsParams['session_type']) {
  return ['available-slots', sessionType] as const;
}

export function useAvailableSlots(params: GetAvailableSlotsParams, enabled = true, venueTimezone?: string) {
  // Use individual values in query key instead of object to ensure stability
  // This prevents React Query from treating it as a new query when object reference changes
  const queryKey = [
    ...availableSlotsQueryKey(params.session_type),
    venueTimezone,
    params.start_date,
    params.end_date,
    params.subject_id,
    params.duration_minutes,
    params.original_session_id,
    params.booking_identifier,
    params.reservation_id,
  ];
  const isSingleWindow = splitDateRangeIntoWindows(params.start_date, params.end_date).length <= 1;

  return useQuery({
    queryKey: queryKey,
    queryFn: () => availabilityApi.getAvailableSlots(params),
    enabled: enabled && !!params.start_date && !!params.end_date && !!params.session_type,
    staleTime: 30 * 1000, // 30 seconds - availability changes frequently
    refetchInterval: isSingleWindow ? 60 * 1000 : false,
  });
}


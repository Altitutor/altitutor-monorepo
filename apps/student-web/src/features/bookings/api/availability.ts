import { splitDateRangeIntoWindows } from '../lib/availability-range';

export interface AvailableSlot {
  start_at: string;
  end_at: string;
  available_staff_ids: string[];
  is_available: boolean;
}

export interface GetAvailableSlotsParams {
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  session_type: 'DRAFTING' | 'TRIAL_SESSION' | 'SUBSIDY_INTERVIEW';
  subject_id?: string;
  duration_minutes?: number;
  original_session_id?: string;
  booking_identifier?: string;
  reservation_id?: string;
}

async function fetchAvailableSlotsWindow(params: GetAvailableSlotsParams): Promise<AvailableSlot[]> {
  const query = new URLSearchParams({
    start_date: params.start_date,
    end_date: params.end_date,
    session_type: params.session_type,
    ...(params.subject_id ? { subject_id: params.subject_id } : {}),
    ...(params.duration_minutes ? { duration_minutes: String(params.duration_minutes) } : {}),
    ...(params.original_session_id ? { original_session_id: params.original_session_id } : {}),
    ...(params.booking_identifier ? { booking_identifier: params.booking_identifier } : {}),
    ...(params.reservation_id ? { reservation_id: params.reservation_id } : {}),
  });
  const response = await fetch(`/api/bookings/availability?${query.toString()}`);
  if (!response.ok) throw new Error('Failed to fetch availability');
  return await response.json() as AvailableSlot[];
}

export const availabilityApi = {
  async getAvailableSlots(params: GetAvailableSlotsParams): Promise<AvailableSlot[]> {
    const windows = splitDateRangeIntoWindows(params.start_date, params.end_date);
    if (windows.length === 0) {
      throw new Error('Invalid availability date range');
    }

    const results = await Promise.all(
      windows.map((window) => fetchAvailableSlotsWindow({ ...params, ...window })),
    );
    return results.flat();
  },
};

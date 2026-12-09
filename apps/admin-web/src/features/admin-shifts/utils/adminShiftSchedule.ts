import { DEFAULT_VENUE_TIMEZONE, schedulingDateKey } from '@altitutor/shared';
import type { AdminShiftScheduleProposal, StoredAdminShiftSchedule } from '../types/schedule';

function scheduleToday() {
  return schedulingDateKey(new Date(), DEFAULT_VENUE_TIMEZONE);
}

export function clockTime(value: string): string {
  return value.slice(0, 5);
}

export function partitionAdminShiftScheduleTimeline(
  timeline: StoredAdminShiftSchedule[] | undefined,
  now: Date
): {
  current: StoredAdminShiftSchedule | undefined;
  upcoming: StoredAdminShiftSchedule[];
} {
  const datedRevisions = timeline?.map((revision) => ({
    revision,
    today: schedulingDateKey(now, revision.timezone),
  }));

  return {
    current: datedRevisions?.find(({ revision, today }) =>
      revision.effectiveFrom <= today && revision.effectiveTo >= today
    )?.revision,
    upcoming: datedRevisions?.filter(({ revision, today }) => revision.effectiveFrom > today)
      .map(({ revision }) => revision) ?? [],
  };
}

export function resolveAdminShiftBounds(
  shift: {
    session_start_date: string | null;
    session_end_date: string | null;
    created_at: string;
  },
  timezone = DEFAULT_VENUE_TIMEZONE,
  today = schedulingDateKey(new Date(), timezone)
): { startDate: string; endDate: string } {
  const createdDate = schedulingDateKey(new Date(shift.created_at), timezone);
  const startDate = shift.session_start_date ?? createdDate;
  const endYear = (shift.session_start_date ?? createdDate).slice(0, 4);
  const endDate = shift.session_end_date ?? `${endYear}-12-31`;
  return {
    startDate: startDate > endDate ? today : startDate,
    endDate,
  };
}

/**
 * A stored revision that has not started can be edited in place.
 * Otherwise the next change begins today, or on the shift start when that is later.
 */
export function resolveAdminShiftEffectiveFrom(
  startDate: string,
  latestEffectiveFrom: string | undefined,
  today = scheduleToday()
): string {
  if (latestEffectiveFrom && latestEffectiveFrom >= today) return latestEffectiveFrom;
  return startDate > today ? startDate : today;
}

export function validateAdminShiftSchedule(input: {
  startTime: string;
  endTime: string;
  startDate: string;
  endDate: string;
  effectiveFrom: string;
  today?: string;
}): string | null {
  const today = input.today ?? scheduleToday();
  if (!input.startTime || !input.endTime || input.endTime <= input.startTime) {
    return 'Duration must finish after the start time.';
  }
  if (!input.startDate || !input.endDate || input.endDate < input.startDate) {
    return 'The shift end date must be on or after its start date.';
  }
  if (input.effectiveFrom < today || input.effectiveFrom < input.startDate || input.effectiveFrom > input.endDate) {
    return 'The effective date must be today or later and inside the shift dates.';
  }
  return null;
}

export function buildAdminShiftScheduleProposal(input: {
  adminShiftId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  status: 'ACTIVE' | 'INACTIVE';
  startDate: string;
  endDate: string;
  effectiveFrom: string;
  timezone: string;
}): AdminShiftScheduleProposal {
  return {
    admin_shift_id: input.adminShiftId,
    day_of_week: input.dayOfWeek,
    start_time: clockTime(input.startTime),
    end_time: clockTime(input.endTime),
    status: input.status,
    start_date: input.startDate,
    end_date: input.endDate,
    effective_from: input.effectiveFrom,
    timezone: input.timezone,
  };
}

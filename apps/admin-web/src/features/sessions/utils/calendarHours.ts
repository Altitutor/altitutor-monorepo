import { DEFAULT_VENUE_TIMEZONE, schedulingDateKey, schedulingMinutes } from "@altitutor/shared";

export function calendarEndMinutes(start: string, end: string, timezone: string) {
  if (!end) return 0;
  return start && schedulingDateKey(new Date(end), timezone) > schedulingDateKey(new Date(start), timezone)
    ? 24 * 60
    : schedulingMinutes(end, timezone);
}

export function adelaideCalendarEndMinutes(start: string, end: string) {
  return calendarEndMinutes(start, end, DEFAULT_VENUE_TIMEZONE);
}

export function calendarHours(
  intervals: Iterable<{ startMinutes?: number; endMinutes?: number }>,
  fitToEvents = false,
) {
  let firstHour = fitToEvents ? Infinity : 9;
  let lastHour = fitToEvents ? -Infinity : 21;
  for (const { startMinutes, endMinutes } of intervals) {
    if (startMinutes !== undefined && Number.isFinite(startMinutes)) {
      firstHour = Math.max(0, Math.min(firstHour, Math.floor(startMinutes / 60)));
    }
    if (endMinutes !== undefined && Number.isFinite(endMinutes)) {
      lastHour = Math.min(24, Math.max(lastHour, Math.ceil(endMinutes / 60)));
    }
  }
  if (firstHour >= lastHour) {
    firstHour = 9;
    lastHour = 21;
  }
  return {
    firstHour,
    slots: Array.from({ length: lastHour - firstHour }, (_, index) => firstHour + index),
  };
}

export function sessionCalendarHours(sessions: Array<{ start_at: string | null; end_at: string | null }>, timezone = DEFAULT_VENUE_TIMEZONE) {
  return calendarHours(sessions.map(({ start_at, end_at }) => ({
    startMinutes: start_at ? schedulingMinutes(start_at, timezone) : undefined,
    endMinutes: end_at ? calendarEndMinutes(start_at ?? "", end_at, timezone) : undefined,
  })));
}

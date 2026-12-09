import { Temporal } from '@js-temporal/polyfill';

export type WallTime = { date: string; time: string };

export function wallTimeOf(instant: string, timezone: string): WallTime {
  const zoned = Temporal.Instant.from(instant).toZonedDateTimeISO(timezone);
  return {
    date: zoned.toPlainDate().toString(),
    time: zoned.toPlainTime().toString({ smallestUnit: 'minute', roundingMode: 'trunc' }),
  };
}

/**
 * A wall time can correspond to no instant during a daylight-saving gap or
 * two instants when the clock moves backward. The form can resolve the latter.
 */
export function possibleSchedulingInstants(wallTime: WallTime, timezone: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wallTime.date) || !/^\d{2}:\d{2}$/.test(wallTime.time)) return [];

  try {
    const wall = Temporal.PlainDateTime.from(`${wallTime.date}T${wallTime.time}`);
    const earlier = wall.toZonedDateTime(timezone, { disambiguation: 'earlier' });
    if (!earlier.toPlainDateTime().equals(wall)) return [];

    const later = wall.toZonedDateTime(timezone, { disambiguation: 'later' });
    const first = earlier.toInstant().toString({ fractionalSecondDigits: 3 });
    return earlier.equals(later) ? [first] : [first, later.toInstant().toString({ fractionalSecondDigits: 3 })];
  } catch {
    return [];
  }
}

export function schedulingUtcOffset(instant: string, timezone: string): string {
  return Temporal.Instant.from(instant).toZonedDateTimeISO(timezone).offset;
}

/** Calendar dates are wall dates in the display timezone. */
export function schedulingDayBounds(date: string, timezone: string) {
  const day = Temporal.PlainDate.from(date);
  const start = day.toZonedDateTime(timezone).toInstant();
  const next = day.add({ days: 1 }).toZonedDateTime(timezone).toInstant();
  return {
    start: start.toString({ fractionalSecondDigits: 3 }),
    end: next.toString({ fractionalSecondDigits: 3 }),
  };
}

export function schedulingMinutes(instant: string, timezone: string): number {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return 0;
  const time = Temporal.Instant.from(date.toISOString()).toZonedDateTimeISO(timezone);
  return time.hour * 60 + time.minute;
}

export function schedulingRangeLabel(start: string, end: string, timezone: string, showDate = false): string {
  const from = new Date(start);
  const to = new Date(end);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to < from) return '';
  const crossesDate = wallTimeOf(from.toISOString(), timezone).date !== wallTimeOf(to.toISOString(), timezone).date;
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone,
    ...(showDate || crossesDate ? { weekday: 'short', month: 'short', day: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  }).formatRange(from, to);
}

export function schedulingCalendarSegment(start: string, end: string, date: string, timezone: string) {
  const bounds = schedulingDayBounds(date, timezone);
  const from = Date.parse(start);
  const to = Date.parse(end);
  const dayStart = Date.parse(bounds.start);
  const dayEnd = Date.parse(bounds.end);
  if (!(from < dayEnd && to > dayStart && from < to)) return null;

  const startMinutes = from <= dayStart ? 0 : schedulingMinutes(start, timezone);
  const endMinutes = to >= dayEnd ? 1440 : schedulingMinutes(end, timezone);
  return { startMinutes, endMinutes: Math.max(startMinutes + 1, endMinutes) };
}

export function bookingNotificationDateTime(start: string, end: string | null, timezone: string) {
  const date = new Date(start);
  const sessionDate = new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone, dateStyle: 'full',
  }).format(date);
  const range = end ? schedulingRangeLabel(start, end, timezone) : new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone, timeStyle: 'short',
  }).format(date);
  return { sessionDate, sessionTime: `${range} (${timezone.replaceAll('_', ' ')})` };
}

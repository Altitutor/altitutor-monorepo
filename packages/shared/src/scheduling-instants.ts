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

import { DEFAULT_VENUE_TIMEZONE, schedulingDateKey } from '@altitutor/shared';

/** Check the notice cutoff in venue calendar days, independently of the host timezone. */
export function isWithinMinAdvanceThreshold(
  sessionStartAtIso: string,
  minAdvanceDays: number,
  now: Date = new Date(),
  timezone = DEFAULT_VENUE_TIMEZONE,
): boolean {
  const today = schedulingDateKey(now, timezone);
  const firstAllowed = new Date(`${today}T00:00:00Z`);
  firstAllowed.setUTCDate(firstAllowed.getUTCDate() + minAdvanceDays);

  return schedulingDateKey(new Date(sessionStartAtIso), timezone) < firstAllowed.toISOString().slice(0, 10);
}

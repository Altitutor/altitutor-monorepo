import { schedulingDateKey, schedulingRangeLabel } from "@altitutor/shared";

export type CalendarTimezones = { timezone: string; venueTimezone: string };

export function CalendarEventTimes({
  start,
  end,
  timezones,
  showDate = false,
}: {
  start: string;
  end: string;
  timezones: CalendarTimezones;
  showDate?: boolean;
}) {
  const { timezone, venueTimezone } = timezones;
  const primary = schedulingRangeLabel(start, end, timezone, showDate);
  if (!primary) return null;
  const differentDate = schedulingDateKey(new Date(start), timezone) !== schedulingDateKey(new Date(start), venueTimezone);
  const venue = venueTimezone === timezone ? null : schedulingRangeLabel(start, end, venueTimezone, showDate || differentDate);
  return (
    <span className="block min-w-0 text-[11px] leading-3">
      <span className="block truncate" title={`${timezone} ${primary}`}>{primary}</span>
      {venue && <span className="block truncate" title={`Venue (${venueTimezone}) ${venue}`}>Venue {venue}</span>}
    </span>
  );
}

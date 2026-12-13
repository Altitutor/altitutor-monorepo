export const DEFAULT_VENUE_TIMEZONE = 'Australia/Adelaide';

const dateKeyFormatters = new Map<string, Intl.DateTimeFormat>();

export function schedulingDateKey(instant: Date, timezone: string): string {
  let formatter = dateKeyFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateKeyFormatters.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(instant);
  const year = parts.find(({ type }) => type === 'year')?.value;
  const month = parts.find(({ type }) => type === 'month')?.value;
  const day = parts.find(({ type }) => type === 'day')?.value;
  return [year, month, day].join('-');
}

export function parseCalendarTimezonePreference(body: unknown): string | null | undefined {
  if (typeof body !== 'object' || body === null || !('calendarTimezone' in body)) return undefined;

  const timezone = body.calendarTimezone;
  if (timezone === null) return null;
  if (typeof timezone !== 'string' || timezone.length > 255) return undefined;
  if (timezone === 'UTC') return timezone;
  if (!timezone.includes('/') || timezone.startsWith('right/') || timezone.startsWith('posix/')) return undefined;

  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: timezone });
    return timezone;
  } catch {
    return undefined;
  }
}

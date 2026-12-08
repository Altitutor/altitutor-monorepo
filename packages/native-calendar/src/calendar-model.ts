import { schedulingDayBounds } from '@altitutor/shared/scheduling-instants';
import { DEFAULT_VENUE_TIMEZONE, schedulingDateKey } from '@altitutor/shared/scheduling-timezone';

export type CalendarSpan = 1 | 3 | 7;
export type CalendarMode = CalendarSpan | 'list';

export const calendarViewOptions: readonly { id: CalendarMode; label: string }[] = [
  { id: 1, label: '1 day' },
  { id: 3, label: '3 days' },
  { id: 7, label: 'Week' },
  { id: 'list', label: 'List' },
];
export type CalendarItem = {
  id: string;
  title: string;
  start: string;
  end: string | null;
  color: string | null;
  cancelled: boolean;
  cancelledLabel?: string;
  kind?: 'session' | 'meeting' | 'interview';
};

export const MEETINGS_CALENDAR_ID = 'meetings';
export const INTERVIEWS_CALENDAR_ID = 'interviews';
export const INTERVIEWS_CALENDAR_COLOR = '#8258AD';

export function sessionCalendarId(session: { session_type?: string | null; class_id: string | null }) {
  if (session.class_id && (!session.session_type || ['CLASS', 'DRAFTING', 'EXAM_COURSE'].includes(session.session_type))) {
    return session.class_id;
  }
  return MEETINGS_CALENDAR_ID;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MINUTES = 24 * 60;

export type CalendarClocks = { timezone: string; venueTimezone: string };

export function calendarDateKey(date: Date, timezone = DEFAULT_VENUE_TIMEZONE): string {
  return schedulingDateKey(date, timezone);
}

export function calendarTime(value: string, timezone = DEFAULT_VENUE_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(new Date(value));
}

export function calendarTimeRange(item: Pick<CalendarItem, 'start' | 'end'>, timezone = DEFAULT_VENUE_TIMEZONE): string {
  const start = calendarTime(item.start, timezone);
  return item.end ? `${start} – ${calendarTime(item.end, timezone)}` : start;
}

export function calendarVenueTime(item: Pick<CalendarItem, 'start' | 'end'>, { timezone, venueTimezone }: CalendarClocks) {
  if (timezone === venueTimezone) return null;
  const date = new Intl.DateTimeFormat('en-AU', {
    timeZone: venueTimezone, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(item.start));
  const endIsAnotherDay = item.end && calendarDateKey(new Date(item.start), venueTimezone) !== calendarDateKey(new Date(item.end), venueTimezone);
  if (endIsAnotherDay && item.end) {
    const endDate = new Intl.DateTimeFormat('en-AU', {
      timeZone: venueTimezone, weekday: 'short', day: 'numeric', month: 'short',
    }).format(new Date(item.end));
    return `Venue ${date}, ${calendarTime(item.start, venueTimezone)} – ${endDate}, ${calendarTime(item.end, venueTimezone)}`;
  }
  return `Venue ${date}, ${calendarTimeRange(item, venueTimezone)}`;
}

function dateOnCalendarDay(key: string, timezone: string): Date {
  const { start, end } = schedulingDayBounds(key, timezone);
  return new Date((Date.parse(start) + Date.parse(end)) / 2);
}

export function parseCalendarDate(value: string | undefined, timezone = DEFAULT_VENUE_TIMEZONE): Date | null {
  if (!value) return null;
  try {
    const date = DAY_KEY.test(value) ? dateOnCalendarDay(value, timezone) : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return DAY_KEY.test(value) && calendarDateKey(date, timezone) !== value ? null : date;
  } catch {
    return null;
  }
}

export function shiftCalendarDay(date: Date, days: number, timezone = DEFAULT_VENUE_TIMEZONE): Date {
  const [year, month, day] = calendarDateKey(date, timezone).split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return dateOnCalendarDay(shifted.toISOString().slice(0, 10), timezone);
}

export function calendarWeekday(date: Date, timezone = DEFAULT_VENUE_TIMEZONE): number {
  const [year, month, day] = calendarDateKey(date, timezone).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function calendarWeekStart(date: Date, timezone = DEFAULT_VENUE_TIMEZONE): Date {
  const weekday = calendarWeekday(date, timezone);
  return shiftCalendarDay(date, weekday === 0 ? -6 : 1 - weekday, timezone);
}

export function calendarWeek(date: Date, timezone = DEFAULT_VENUE_TIMEZONE): Date[] {
  const monday = calendarWeekStart(date, timezone);
  return Array.from({ length: 7 }, (_, index) => shiftCalendarDay(monday, index, timezone));
}

export function visibleCalendarDays(anchor: Date, span: CalendarSpan, timezone = DEFAULT_VENUE_TIMEZONE): Date[] {
  if (span === 7) return calendarWeek(anchor, timezone);
  return Array.from({ length: span }, (_, index) => shiftCalendarDay(anchor, index, timezone));
}

export function calendarWeekStripDays(anchor: Date, span: 1 | 3, timezone = DEFAULT_VENUE_TIMEZONE): Date[] {
  const monday = calendarWeekStart(anchor, timezone);
  const earliestDayKeepingSelectionVisible = shiftCalendarDay(anchor, span - 7, timezone);
  const first = monday > earliestDayKeepingSelectionVisible ? monday : earliestDayKeepingSelectionVisible;
  return Array.from({ length: 7 }, (_, index) => shiftCalendarDay(first, index, timezone));
}

export function calendarDayNumber(date: Date, timezone = DEFAULT_VENUE_TIMEZONE): number {
  const [year, month, day] = calendarDateKey(date, timezone).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / (24 * 60 * 60 * 1000);
}

const minuteFormatters = new Map<string, Intl.DateTimeFormat>();

export function calendarMinutes(value: Date, timezone = DEFAULT_VENUE_TIMEZONE): number {
  let formatter = minuteFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
    });
    minuteFormatters.set(timezone, formatter);
  }
  const parts = formatter.formatToParts(value);
  return Number(parts.find(({ type }) => type === 'hour')?.value) % 24 * 60
    + Number(parts.find(({ type }) => type === 'minute')?.value);
}

export function calendarDateRange(date: Date, days = 1, timezone = DEFAULT_VENUE_TIMEZONE) {
  const from = schedulingDayBounds(calendarDateKey(date, timezone), timezone).start;
  const end = shiftCalendarDay(date, days, timezone);
  return { from, to: schedulingDayBounds(calendarDateKey(end, timezone), timezone).start };
}

// Compatibility for consumers whose calendar explicitly uses the former default.
export const adelaideDateKey = (date: Date) => calendarDateKey(date);
export const addAdelaideDays = (date: Date, days: number) => shiftCalendarDay(date, days);
export const adelaideWeekday = (date: Date) => calendarWeekday(date);
export const startOfAdelaideWeek = (date: Date) => calendarWeekStart(date);
export const adelaideWeek = (date: Date) => calendarWeek(date);
export const adelaideMinutes = (date: Date) => calendarMinutes(date);

export function calendarItemMinutes({ start, end }: { start: string; end: string | null }, day?: string, timezone = DEFAULT_VENUE_TIMEZONE) {
  const startDate = new Date(start);
  const startDay = calendarDateKey(startDate, timezone);
  const endDate = end ? new Date(end) : null;
  const endDay = endDate ? calendarDateKey(endDate, timezone) : startDay;
  const target = day ?? startDay;
  if (target < startDay || target > endDay) return null;

  const startMin = target === startDay ? calendarMinutes(startDate, timezone) : 0;
  if (!endDate) return { startMin, endMin: Math.min(DAY_MINUTES, startMin + 60) };
  if (target !== endDay) return { startMin, endMin: DAY_MINUTES };

  const endMin = calendarMinutes(endDate, timezone);
  if (target !== startDay && endMin === 0) return null;
  return { startMin, endMin: Math.max(startMin + 1, endMin) };
}

export function calendarSwipeDirection(translation: number, velocity: number, width: number): -1 | 0 | 1 {
  'worklet';
  if (Math.abs(translation) >= Math.min(72, width * 0.35)) return translation < 0 ? 1 : -1;
  if (Math.abs(velocity) >= 450 && Math.abs(translation) >= 12 && translation * velocity > 0) {
    return velocity < 0 ? 1 : -1;
  }
  return 0;
}

export type DayLayoutEvent = { id: string; startMin: number; endMin: number };

export function layoutDayEvents(events: DayLayoutEvent[]): { id: string; column: number; columns: number; cluster: number }[] {
  const sorted = [...events].sort((left, right) => left.startMin - right.startMin || left.endMin - right.endMin);
  const placed: { id: string; column: number; endMin: number; cluster: number }[] = [];
  let cluster = 0;
  let clusterEnd = -1;
  for (const event of sorted) {
    if (event.startMin >= clusterEnd) {
      cluster += 1;
      clusterEnd = event.endMin;
    } else {
      clusterEnd = Math.max(clusterEnd, event.endMin);
    }
    const used = placed.filter((item) => item.cluster === cluster && item.endMin > event.startMin).map((item) => item.column);
    let column = 0;
    while (used.includes(column)) column += 1;
    placed.push({ id: event.id, column, endMin: event.endMin, cluster });
  }
  return placed.map((item) => ({
    id: item.id,
    column: item.column,
    cluster: item.cluster,
    columns: Math.max(...placed.filter((peer) => peer.cluster === item.cluster).map((peer) => peer.column)) + 1,
  }));
}

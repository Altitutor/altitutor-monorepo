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

const TIME_ZONE = 'Australia/Adelaide';
const DATE_KEY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MINUTES = 24 * 60;
const MINUTES_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
});
const TIME_FORMAT = new Intl.DateTimeFormat('en-AU', {
  timeZone: TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function adelaideDateKey(date: Date): string {
  return DATE_KEY_FORMAT.format(date);
}

export function calendarTime(value: string): string {
  return TIME_FORMAT.format(new Date(value));
}

export function calendarTimeRange(item: Pick<CalendarItem, 'start' | 'end'>): string {
  const start = calendarTime(item.start);
  return item.end ? `${start} – ${calendarTime(item.end)}` : start;
}

function dateOnAdelaideDay(key: string): Date {
  return new Date(`${key}T12:00:00+10:30`);
}

export function parseCalendarDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = DAY_KEY.test(value) ? dateOnAdelaideDay(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return DAY_KEY.test(value) && adelaideDateKey(date) !== value ? null : date;
}

export function addAdelaideDays(date: Date, days: number): Date {
  const [year, month, day] = adelaideDateKey(date).split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return dateOnAdelaideDay(shifted.toISOString().slice(0, 10));
}

export function adelaideWeekday(date: Date): number {
  const [year, month, day] = adelaideDateKey(date).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function startOfAdelaideWeek(date: Date): Date {
  const weekday = adelaideWeekday(date);
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  return addAdelaideDays(date, mondayOffset);
}

export function adelaideWeek(date: Date): Date[] {
  const monday = startOfAdelaideWeek(date);
  return Array.from({ length: 7 }, (_, index) => addAdelaideDays(monday, index));
}

export function visibleCalendarDays(anchor: Date, span: CalendarSpan): Date[] {
  if (span === 7) return adelaideWeek(anchor);
  return Array.from({ length: span }, (_, index) => addAdelaideDays(anchor, index));
}

export function calendarWeekStripDays(anchor: Date, span: 1 | 3): Date[] {
  const monday = startOfAdelaideWeek(anchor);
  const earliestDayKeepingSelectionVisible = addAdelaideDays(anchor, span - 7);
  const first = monday > earliestDayKeepingSelectionVisible ? monday : earliestDayKeepingSelectionVisible;
  return Array.from({ length: 7 }, (_, index) => addAdelaideDays(first, index));
}

export function calendarDayNumber(date: Date): number {
  const [year, month, day] = adelaideDateKey(date).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / (24 * 60 * 60 * 1000);
}

export function adelaideMinutes(value: Date): number {
  const parts = MINUTES_FORMAT.formatToParts(value);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value);
  return ((hour === 24 ? 0 : hour) * 60) + minute;
}

export function calendarItemMinutes({ start, end }: { start: string; end: string | null }, day?: string) {
  const startDate = new Date(start);
  const startDay = adelaideDateKey(startDate);
  const endDate = end ? new Date(end) : null;
  const endDay = endDate ? adelaideDateKey(endDate) : startDay;
  const target = day ?? startDay;
  if (target < startDay || target > endDay) return null;

  const startMin = target === startDay ? adelaideMinutes(startDate) : 0;
  if (!endDate) return { startMin, endMin: Math.min(DAY_MINUTES, startMin + 60) };
  if (target !== endDay) return { startMin, endMin: DAY_MINUTES };

  const endMin = adelaideMinutes(endDate);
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

import { calendarDateKey, calendarDateRange, calendarTimeRange } from '@altitutor/native-calendar/model';
import { DEFAULT_VENUE_TIMEZONE, hasSessionStarted } from '@altitutor/shared';
import { staffMaySubmitTutorLog } from '@altitutor/shared/pay-tiers';

const INTERVIEW_TYPES = new Set(['STAFF_INTERVIEW', 'SUBSIDY_INTERVIEW']);

export const adelaideDateKey = calendarDateKey;
export const adelaideDayRange = calendarDateRange;

export function sessionDate(value: string | Date, timezone = DEFAULT_VENUE_TIMEZONE) {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(value));
}

export function sessionTime(start: string | null, end?: string | null, timezone = DEFAULT_VENUE_TIMEZONE) {
  return start ? calendarTimeRange({ start, end: end ?? null }, timezone) : 'Time to be confirmed';
}

export function sessionTypeLabel(type: string | null | undefined) {
  if (type === 'CHECK_IN') return 'Check-in';
  return type ? type.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Session';
}

export function sessionTitle(row: {
  short_name: string | null;
  long_name: string | null;
  subject_name: string | null;
  session_type: string | null;
}) {
  return row.short_name || row.long_name || row.subject_name || sessionTypeLabel(row.session_type);
}

export function mayShowSession(type: string | null) {
  return !type || !INTERVIEW_TYPES.has(type);
}

type LoggableSession = {
  start_at: string | null;
  session_type: string | null;
  session_status: string | null;
  calendar_tombstone_until: string | null;
};

export function sessionIsCancelled(session: Pick<LoggableSession, 'session_status' | 'calendar_tombstone_until'>) {
  return session.session_status !== 'ACTIVE' || session.calendar_tombstone_until !== null;
}

export function mayLogSession(
  session: LoggableSession,
  assignmentType: string | null | undefined,
  retainedLog: object | null,
  now = new Date(),
) {
  return !retainedLog &&
    mayShowSession(session.session_type) &&
    !sessionIsCancelled(session) &&
    hasSessionStarted(session.start_at, now) &&
    staffMaySubmitTutorLog(session.session_type, assignmentType);
}

export function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Record<string, unknown> =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry));
}

export type SessionPerson = {
  id: string;
  name: string;
  type?: string;
  plannedAbsence: boolean;
  swapped: boolean;
  swappedIn: boolean;
  swappedName?: string;
  extra: boolean;
};

function nameFromRecord(entry: Record<string, unknown>) {
  return [entry.first_name, entry.last_name].filter((value) => typeof value === 'string' && value.trim()).join(' ');
}

export function readPeople(value: unknown): SessionPerson[] {
  return records(value).flatMap((entry) => {
    if (typeof entry.id !== 'string' || !entry.id) return [];
    const swappedStaff = records([entry.swapped_staff])[0];
    return [{
      id: entry.id,
      name: nameFromRecord(entry) || 'Name unavailable',
      type: typeof entry.type === 'string' ? entry.type : undefined,
      plannedAbsence: entry.planned_absence === true,
      swapped: entry.is_swapped === true,
      swappedIn: entry.is_swapped_in === true,
      swappedName: swappedStaff ? nameFromRecord(swappedStaff) : undefined,
      extra: entry.is_extra === true,
    }];
  });
}

export function plainNote(content: unknown): string {
  if (typeof content === 'string') return content;
  if (typeof content !== 'object' || content === null) return '';
  const entry = records([content])[0];
  if (!entry) return '';
  if (typeof entry.text === 'string') return entry.text;
  if (!Array.isArray(entry.content)) return '';
  return entry.content.map(plainNote).filter(Boolean).join(entry.type === 'paragraph' ? '' : '\n');
}

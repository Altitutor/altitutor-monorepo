import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addAdelaideDays,
  adelaideDateKey,
  adelaideWeek,
  calendarItemMinutes,
  calendarDateKey,
  calendarDateRange,
  calendarVenueTime,
  calendarSwipeDirection,
  calendarWeekStripDays,
  parseCalendarDate,
  layoutDayEvents,
  MEETINGS_CALENDAR_ID,
  sessionCalendarId,
  visibleCalendarDays,
} from '@altitutor/native-calendar/model';

import { sessionIsCancelled } from './calendar-model';

test('a cancelled session is one the student will miss or missed', () => {
  assert.equal(sessionIsCancelled({ planned_absence: true, tutor_log_marked_absent: null }), true);
  assert.equal(sessionIsCancelled({ planned_absence: false, tutor_log_marked_absent: true }), true);
  assert.equal(sessionIsCancelled({ planned_absence: false, tutor_log_marked_absent: false }), false);
  assert.equal(sessionIsCancelled({ planned_absence: null, tutor_log_marked_absent: null }), false);
});

test('class calendars remain separate from meeting calendar rows', () => {
  for (const session_type of ['CLASS', 'DRAFTING', 'EXAM_COURSE']) {
    assert.equal(sessionCalendarId({ class_id: 'class-1', session_type }), 'class-1');
  }
  for (const session_type of ['TRIAL_SESSION', 'CHECK_IN', 'HOMEWORK_HELP', 'SUBSIDY_INTERVIEW']) {
    assert.equal(sessionCalendarId({ class_id: 'class-1', session_type }), MEETINGS_CALENDAR_ID);
  }
  assert.equal(sessionCalendarId({ class_id: null, session_type: 'CHECK_IN' }), MEETINGS_CALENDAR_ID);
});

test('weeks start on Monday and day spans stay in Adelaide dates', () => {
  const monday = new Date('2026-09-27T14:30:00.000Z');
  assert.equal(adelaideDateKey(monday), '2026-09-28');
  assert.deepEqual(adelaideWeek(monday).map(adelaideDateKey), [
    '2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
  ]);
  assert.equal(adelaideDateKey(addAdelaideDays(monday, 1)), '2026-09-29');
  assert.deepEqual(visibleCalendarDays(addAdelaideDays(monday, 2), 3).map(adelaideDateKey), [
    '2026-09-30', '2026-10-01', '2026-10-02',
  ]);
});

test('overlapping sessions share the hour side by side', () => {
  const placed = layoutDayEvents([
    { id: 'a', startMin: 600, endMin: 660 },
    { id: 'b', startMin: 630, endMin: 690 },
    { id: 'c', startMin: 720, endMin: 780 },
  ]);
  const byId = new Map(placed.map((item) => [item.id, item]));
  assert.equal(byId.get('a')?.columns, 2);
  assert.equal(byId.get('b')?.columns, 2);
  assert.notEqual(byId.get('a')?.column, byId.get('b')?.column);
  assert.equal(byId.get('a')?.cluster, byId.get('b')?.cluster);
  assert.notEqual(byId.get('a')?.cluster, byId.get('c')?.cluster);
  assert.equal(byId.get('c')?.columns, 1);
});

test('three-day selection remains entirely in the date strip across a week boundary', () => {
  const saturday = parseCalendarDate('2026-10-03')!;
  const days = calendarWeekStripDays(saturday, 3).map(adelaideDateKey);
  assert.deepEqual(days.slice(-3), ['2026-10-03', '2026-10-04', '2026-10-05']);
  assert.equal(days.length, 7);
});

test('notification dates keep the Adelaide day and reject invalid input', () => {
  assert.equal(adelaideDateKey(parseCalendarDate('2026-10-04')!), '2026-10-04');
  assert.equal(adelaideDateKey(parseCalendarDate('2026-10-03T16:00:00.000Z')!), '2026-10-04');
  assert.equal(parseCalendarDate('2026-02-31'), null);
  assert.equal(parseCalendarDate('unparseable'), null);
});

test('a timeline event ends at midnight in its starting day column', () => {
  assert.deepEqual(calendarItemMinutes({
    start: '2026-10-04T13:00:00.000Z',
    end: '2026-10-04T14:00:00.000Z',
  }), { startMin: 1410, endMin: 1440 });
  assert.deepEqual(calendarItemMinutes({
    start: '2026-10-04T02:00:00.000Z',
    end: '2026-10-04T02:15:00.000Z',
  }), { startMin: 750, endMin: 765 });
});

test('a quick flick or deliberate drag advances one snap interval', () => {
  assert.equal(calendarSwipeDirection(-28, -700, 300), 1);
  assert.equal(calendarSwipeDirection(106, 0, 300), -1);
  assert.equal(calendarSwipeDirection(-24, 25, 300), 0);
  assert.equal(calendarSwipeDirection(-108, 850, 300), 1);
});

test('an overnight event occupies both day columns and stops at its true end', () => {
  const item = { start: '2026-12-01T13:00:00Z', end: '2026-12-01T14:00:00Z' };
  assert.deepEqual(calendarItemMinutes(item, '2026-12-01'), { startMin: 1410, endMin: 1440 });
  assert.deepEqual(calendarItemMinutes(item, '2026-12-02'), { startMin: 0, endMin: 30 });
  assert.equal(calendarItemMinutes(item, '2026-12-03'), null);
  assert.equal(calendarItemMinutes({ ...item, end: '2026-12-01T13:30:00Z' }, '2026-12-02'), null);
});


test('the account date positions an event and retains the different venue date', () => {
  const timezone = 'America/Los_Angeles';
  const item = { start: '2026-12-07T16:30:00.000Z', end: '2026-12-07T17:30:00.000Z' };
  const day = parseCalendarDate('2026-12-07', timezone)!;
  assert.equal(calendarDateKey(day, timezone), '2026-12-07');
  assert.deepEqual(calendarDateRange(day, 1, timezone), {
    from: '2026-12-07T08:00:00.000Z', to: '2026-12-08T08:00:00.000Z',
  });
  assert.deepEqual(calendarItemMinutes(item, '2026-12-07', timezone), { startMin: 510, endMin: 570 });
  assert.match(calendarVenueTime(item, { timezone, venueTimezone: 'Australia/Adelaide' }) ?? '', /Venue Tue.*8 Dec.*3:00.*4:00/);
});

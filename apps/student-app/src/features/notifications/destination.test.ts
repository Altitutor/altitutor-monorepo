import assert from 'node:assert/strict';
import test from 'node:test';

import { notificationDestination } from './destination';

const sessionId = '12345678-1234-4321-8311-123456789012';
const startAt = '2026-12-01T06:30:00.000Z';

test('both an absence inbox item and a reminder push target the same calendar detail', () => {
  const expected = { name: 'calendar', sessionId, date: startAt };
  assert.deepEqual(notificationDestination({
    actionUrl: '/classes', type: 'STUDENT_ABSENCE_LOGGED', metadata: { sessionId, startAt },
  }), expected);
  assert.deepEqual(notificationDestination({ destination: 'classes', sessionId, startAt }), expected);
});

test('interviews retain their web path and billing opens in the app', () => {
  assert.deepEqual(notificationDestination({ actionUrl: '/interviews/rounds/round/results?tab=feedback' }), {
    name: 'interview', path: '/interviews/rounds/round/results?tab=feedback',
  });
  assert.deepEqual(notificationDestination({ actionUrl: '/billing' }), { name: 'billing' });
  assert.equal(notificationDestination({ actionUrl: '//example.com/interviews/rounds/round' }), null);
});

test('a cancelled session retains its calendar date and cancellation state', () => {
  assert.deepEqual(notificationDestination({
    type: 'STUDENT_SESSION_CHANGED',
    metadata: { sessionId, startAt, cancelled: true },
  }), { name: 'calendar', sessionId, date: startAt, cancelled: true });
});

import {
  createNotificationRealtimeDiagnostics,
  sanitizeNotificationRealtimeEvent,
} from '../notification-realtime-diagnostics';

it('ignores successful joins, transport failures and rate limits', () => {
  const capture = jest.fn();
  const diagnostics = createNotificationRealtimeDiagnostics('admin-web', capture)('fixture-id');
  diagnostics.onChannelStatus('SUBSCRIBED');
  diagnostics.onChannelStatus('CHANNEL_ERROR', new Error('too_many_channels'));
  diagnostics.onChannelStatus('TIMED_OUT');
  diagnostics.onSystem({ extension: 'postgres_changes', status: 'ok' });
  diagnostics.onSystem({ extension: 'system', status: 'error' });
  expect(capture).not.toHaveBeenCalled();
});

it('deduplicates failures across joins and reports only fixed categories', () => {
  const capture = jest.fn();
  const diagnostics = createNotificationRealtimeDiagnostics('tutor-web', capture);
  const error = new Error('private reply', { cause: new Error('invalid column for filter staff_id: private ID') });
  diagnostics('fixture-id').onChannelStatus('CHANNEL_ERROR', error);
  diagnostics('different-id').onSystem({
    extension: 'postgres_changes', status: 'error', message: 'invalid column for filter staff_id',
  });
  diagnostics('00000000-0000-0000-0000-000000000001').onChannelStatus('CHANNEL_ERROR', error);
  expect(capture).toHaveBeenCalledTimes(2);
  expect(capture.mock.calls.map(([event]) => event.tags)).toEqual([
    { app: 'tutor-web', 'notification.realtime.failure': 'staff_filter_rejected', 'notification.realtime.staff_filter': 'other' },
    { app: 'tutor-web', 'notification.realtime.failure': 'staff_filter_rejected', 'notification.realtime.staff_filter': 'uuid' },
  ]);
  expect(JSON.stringify(capture.mock.calls)).not.toMatch(/private|fixture-id|00000000/);
});

it('contains telemetry failures and rejects diagnostic events with unknown categories', () => {
  const capture = jest.fn(() => { throw new Error('unavailable'); });
  const diagnostics = createNotificationRealtimeDiagnostics('admin-web', capture)('fixture-id');
  const notify = () => diagnostics.onSystem({ extension: 'postgres_changes', status: 'error' });
  expect(notify).not.toThrow();
  notify();
  expect(capture).toHaveBeenCalledTimes(1);
  expect(sanitizeNotificationRealtimeEvent({
    message: 'Staff notification Realtime subscription failure',
    tags: { app: 'unknown' },
  })).toBeNull();
});

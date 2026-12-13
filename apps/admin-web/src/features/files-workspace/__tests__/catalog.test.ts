import { anyLinkedTopic, canPreviewWorkspaceImage, noLinkedTopics, readWorkspaceFilters, workspaceDateGroup, workspaceDateLabel } from '../catalog';

test('Files filters retain valid items and distinguish linked, unlinked, and specific Topics', () => {
  const topicId = '30000000-0000-0000-0000-000000000001';
  expect(readWorkspaceFilters({
    kind: ['folder', 'database', 'invalid', 32],
    topics: [noLinkedTopics, anyLinkedTopic, topicId, '),id.eq.bad'],
  })).toEqual({
    kinds: ['folder', 'database'],
    includeUnlinked: true,
    includeLinked: true,
    topicIds: [topicId],
  });
  expect(readWorkspaceFilters({})).toEqual({ kinds: [], includeUnlinked: false, includeLinked: false, topicIds: [] });
});

test('Files dates use a short date or a local time today and group by calendar day', () => {
  const today = new Date(2026, 10, 6, 17, 30);
  const thisAfternoon = new Date(2026, 10, 6, 16, 20).toISOString();
  const yesterday = new Date(2026, 10, 5, 16, 20).toISOString();
  expect(workspaceDateLabel(thisAfternoon, today)).toBe('4:20 pm');
  expect(workspaceDateLabel(yesterday, today)).toBe('5 Nov');
  expect(workspaceDateGroup(thisAfternoon, today)).toBe('Today');
  expect(workspaceDateGroup(yesterday, today)).toBe('Yesterday');
  expect(workspaceDateGroup(new Date(2026, 10, 1).toISOString(), today)).toBe('Previous 7 days');
  expect(workspaceDateGroup(null, today)).toBe('No date');
});

test('grid previews are limited to supported raster formats with bounded asset sizes', () => {
  expect(canPreviewWorkspaceImage('image/png', 1024)).toBe(true);
  expect(canPreviewWorkspaceImage('image/svg+xml', 1024)).toBe(false);
  expect(canPreviewWorkspaceImage('image/png', 9 * 1024 * 1024)).toBe(false);
  expect(canPreviewWorkspaceImage('image/png', null)).toBe(false);
});

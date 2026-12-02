import type { DatabaseViewConfig } from '../contract';
import { databaseViewConfigsMatch, databaseViewUpdate, editDatabaseViewDraft } from '../view-draft';

const viewId = 'saved-view';
const config: DatabaseViewConfig = { sort: { fieldId: 'priority', direction: 'desc' }, filter: null };

test('a saved view draft keeps its original revision when a refreshed snapshot arrives during editing', () => {
  const initial = editDatabaseViewDraft(undefined, viewId, 12, config);
  const next = { ...config, filter: { fieldId: 'stage', operator: 'equals' as const, value: 'Open' } };
  const editedAgain = editDatabaseViewDraft(initial, viewId, 13, next);

  expect(editedAgain).toMatchObject({ baseSchemaRevision: 12, config: next });
  expect(databaseViewUpdate(editedAgain, viewId, 13, next)).toBeNull();
  expect(databaseViewUpdate(editedAgain, viewId, 12, next)).toEqual({
    type: 'update-view', id: viewId, config: next, expectedSchemaRevision: 12,
  });
});

test('switching views establishes a new base and ignores JSON key order', () => {
  const first = editDatabaseViewDraft(undefined, viewId, 12, config);
  const other = editDatabaseViewDraft(first, 'other', 13, config);

  expect(other.baseSchemaRevision).toBe(13);
  expect(databaseViewUpdate(other, viewId, 13, config)).toBeNull();
  expect(databaseViewConfigsMatch(config, { filter: null, sort: { direction: 'desc', fieldId: 'priority' } })).toBe(true);
});

import { databaseLayoutConfig, nextAvailableDatabaseName } from '../view-controls';

test('inline creation chooses an unused case-insensitive default name', () => {
  expect(nextAvailableDatabaseName('Board', ['BOARD', 'Board 2', 'Board 4'])).toBe('Board 3');
  expect(nextAvailableDatabaseName('Table', ['Board'])).toBe('Table');
});

test('creating or changing a saved view persists its layout independently of browse controls', () => {
  const layout = { type: 'board', fieldId: 'stage' } as const;
  expect(databaseLayoutConfig(layout)).toEqual({ layout, sort: null, filter: null });
});

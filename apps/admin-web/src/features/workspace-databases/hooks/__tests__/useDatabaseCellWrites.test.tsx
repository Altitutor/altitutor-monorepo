import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useAuthStore, type User } from '@/shared/lib/supabase/auth';
import { changeDatabase } from '../../api';
import type { WorkspaceDatabaseChange } from '../../contract';
import { useDatabaseCellWrites } from '../useDatabaseCellWrites';

jest.mock('../../api', () => ({ changeDatabase: jest.fn() }));

const change = jest.mocked(changeDatabase);
const recordId = '54700000-0000-4000-8000-000000000004';
const fieldId = '54700000-0000-4000-8000-000000000002';
const otherFieldId = '54700000-0000-4000-8000-000000000003';
const databaseId = '54700000-0000-4000-8000-000000000001';
const key = `${recordId}:${fieldId}`;
const storageKey = () => `admin-database-cell-writes-v1:${useAuthStore.getState().user?.id}:${databaseId}`;

function identity() {
  return { id: randomUUID() } as User;
}

function renderWrites() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useDatabaseCellWrites(databaseId), { wrapper });
}

beforeAll(() => {
  if (!globalThis.crypto.randomUUID) {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  }
});

beforeEach(() => {
  window.sessionStorage.clear();
  change.mockReset();
  useAuthStore.setState({ user: identity(), loading: false });
});

test('keeps a conflicted draft until the author explicitly reapplies against the returned revision', async () => {
  change.mockResolvedValueOnce({
    status: 'conflict',
    id: 'database',
    revision: 4,
    schemaRevision: 1,
    target: 'cell',
    cell: { value: 'Other session', revision: 2 },
  }).mockResolvedValueOnce({ status: 'saved', id: 'database', revision: 5, schemaRevision: 1 });
  const { result } = renderWrites();

  act(() => result.current.edit(recordId, fieldId, 'Local draft', 1));
  await waitFor(() => expect(result.current.writes[key]?.state).toBe('conflict'));
  expect(change).toHaveBeenCalledTimes(1);
  expect(result.current.writes[key]).toMatchObject({ value: 'Local draft', current: { value: 'Other session', revision: 2 } });

  const firstRequest = change.mock.calls[0][2];
  act(() => result.current.retry(result.current.writes[key]));
  await waitFor(() => expect(result.current.writes[key]).toBeUndefined());
  expect(change).toHaveBeenLastCalledWith(databaseId, expect.objectContaining({ expectedRevision: 2, value: 'Local draft' }), expect.not.stringMatching(firstRequest));
});

test('reuses the same request when a write might have committed before a network error', async () => {
  change.mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({ status: 'saved', id: 'database', revision: 4, schemaRevision: 1 });
  const { result } = renderWrites();

  act(() => result.current.edit(recordId, fieldId, true, 3));
  await waitFor(() => expect(result.current.writes[key]?.state).toBe('error'));
  const firstRequest = change.mock.calls[0];
  act(() => result.current.retry(result.current.writes[key]));

  await waitFor(() => expect(result.current.writes[key]).toBeUndefined());
  expect(change.mock.calls[1]).toEqual(firstRequest);
});

test('preserves raw text across Files navigation and scopes the draft to the authenticated user', () => {
  const actor = useAuthStore.getState().user;
  const before = renderWrites();
  act(() => before.result.current.draft(recordId, fieldId, 'Incomplete edit', 'Original', 4));
  expect(JSON.parse(window.sessionStorage.getItem(storageKey()) ?? '[]')).toMatchObject([
    { state: 'draft', raw: 'Incomplete edit', initial: 'Original', expectedRevision: 4 },
  ]);
  before.unmount();

  const reopened = renderWrites();
  expect(reopened.result.current.writes[key]).toMatchObject({ state: 'draft', raw: 'Incomplete edit', expectedRevision: 4 });
  act(() => useAuthStore.setState({ user: identity() }));
  expect(reopened.result.current.writes).toEqual({});
  act(() => useAuthStore.setState({ user: actor }));
  expect(reopened.result.current.writes[key]).toMatchObject({ state: 'draft', raw: 'Incomplete edit' });

  act(() => reopened.result.current.dismiss(reopened.result.current.writes[key]));
  expect(window.sessionStorage.getItem(storageKey())).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

test('recovers an unconfirmed save from session storage without replaying it until Retry', async () => {
  const requestId = randomUUID();
  window.sessionStorage.setItem(storageKey(), JSON.stringify([
    { state: 'draft', recordId, fieldId: otherFieldId, raw: 'Unfinished', initial: null, expectedRevision: 0 },
    { state: 'saving', recordId, fieldId, value: 'Unconfirmed', expectedRevision: 1, requestId },
  ]));
  change.mockResolvedValueOnce({ status: 'saved', id: databaseId, revision: 4, schemaRevision: 1 });
  const { result } = renderWrites();

  expect(result.current.writes[key]).toMatchObject({ state: 'error', value: 'Unconfirmed', expectedRevision: 1, requestId });
  expect(result.current.writes[`${recordId}:${otherFieldId}`]).toMatchObject({ state: 'draft', raw: 'Unfinished' });
  expect(change).not.toHaveBeenCalled();
  act(() => result.current.retry(result.current.writes[key]));
  await waitFor(() => expect(result.current.writes[key]).toBeUndefined());

  expect(change).toHaveBeenCalledWith(databaseId, { type: 'set-cell', recordId, fieldId, value: 'Unconfirmed', expectedRevision: 1 }, requestId);
  expect(JSON.parse(window.sessionStorage.getItem(storageKey()) ?? '[]')).toHaveLength(1);
});

test('updates the reopened pane when its request completes during Files navigation', async () => {
  let finish!: (result: WorkspaceDatabaseChange) => void;
  change.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const before = renderWrites();
  act(() => before.result.current.edit(recordId, fieldId, 'Saving across navigation', 3));
  before.unmount();

  const reopened = renderWrites();
  expect(reopened.result.current.writes[key]).toMatchObject({ state: 'saving', value: 'Saving across navigation' });
  await act(async () => finish({ status: 'saved', id: databaseId, revision: 4, schemaRevision: 1 }));

  expect(reopened.result.current.writes[key]).toBeUndefined();
  expect(window.sessionStorage.getItem(storageKey())).toBeNull();
  expect(change).toHaveBeenCalledTimes(1);
});

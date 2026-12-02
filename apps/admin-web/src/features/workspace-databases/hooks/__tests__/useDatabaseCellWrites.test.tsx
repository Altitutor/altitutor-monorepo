import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { changeDatabase } from '../../api';
import { useDatabaseCellWrites } from '../useDatabaseCellWrites';

jest.mock('../../api', () => ({ changeDatabase: jest.fn() }));

const change = jest.mocked(changeDatabase);
const key = 'record:field';

function renderWrites() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useDatabaseCellWrites('database'), { wrapper });
}

beforeAll(() => {
  if (!globalThis.crypto.randomUUID) {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  }
});

beforeEach(() => change.mockReset());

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

  act(() => result.current.edit('record', 'field', 'Local draft', 1));
  await waitFor(() => expect(result.current.writes[key]?.state).toBe('conflict'));
  expect(change).toHaveBeenCalledTimes(1);
  expect(result.current.writes[key]).toMatchObject({ value: 'Local draft', current: { value: 'Other session', revision: 2 } });

  const firstRequest = change.mock.calls[0][2];
  act(() => result.current.retry(result.current.writes[key]));
  await waitFor(() => expect(result.current.writes[key]).toBeUndefined());
  expect(change).toHaveBeenLastCalledWith('database', expect.objectContaining({ expectedRevision: 2, value: 'Local draft' }), expect.not.stringMatching(firstRequest));
});

test('reuses the same request when a write might have committed before a network error', async () => {
  change.mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({ status: 'saved', id: 'database', revision: 4, schemaRevision: 1 });
  const { result } = renderWrites();

  act(() => result.current.edit('record', 'field', true, 3));
  await waitFor(() => expect(result.current.writes[key]?.state).toBe('error'));
  const firstRequest = change.mock.calls[0];
  act(() => result.current.retry(result.current.writes[key]));

  await waitFor(() => expect(result.current.writes[key]).toBeUndefined());
  expect(change.mock.calls[1]).toEqual(firstRequest);
});

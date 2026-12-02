import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useSupabasePrivateWorkspaceInvalidation } from '../useSupabaseRealtimeInvalidation';

jest.unmock('../useSupabaseRealtimeInvalidation');

let mockStatus: ((status: string) => void) | undefined;
let mockChanged: (() => void) | undefined;

const mockRoom = { on: jest.fn(), subscribe: jest.fn(), teardown: jest.fn() };
mockRoom.on.mockImplementation((_type: string, _filter: unknown, callback: () => void) => {
  mockChanged = callback;
  return mockRoom;
});
mockRoom.subscribe.mockImplementation((callback: (status: string) => void) => {
  mockStatus = callback;
  return mockRoom;
});

const mockSupabase = {
  channel: jest.fn(() => mockRoom),
  removeChannel: jest.fn(async () => 'ok'),
};

jest.mock('@/shared/lib/supabase/client', () => ({ useSupabaseClient: () => mockSupabase }));
jest.mock('@/shared/lib/supabase/auth', () => {
  const state = { user: { id: 'admin-fixture' } };
  return { useAuthStore: Object.assign(
    (select: (store: typeof state) => unknown) => select(state),
    { getState: () => state },
  ) };
});

test('a private room refreshes the durable snapshot after initial connection and subsequent changes', async () => {
  let settleFirstRead!: (revision: number) => void;
  const firstRead = new Promise<number>((resolve) => { settleFirstRead = resolve; });
  const read = jest.fn().mockResolvedValue(2).mockReturnValueOnce(firstRead);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = ['native-item', 'record'] as const;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, unmount } = renderHook(() => {
    const query = useQuery({ queryKey: key, queryFn: read });
    useSupabasePrivateWorkspaceInvalidation('workspace-database:record', key);
    return query;
  }, { wrapper });

  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(mockSupabase.channel).toHaveBeenCalledWith('workspace-database:record', { config: { private: true } });
  await act(async () => { mockStatus?.('SUBSCRIBED'); settleFirstRead(1); });
  await waitFor(() => expect(result.current.data).toBe(2));
  expect(read).toHaveBeenCalledTimes(2);

  read.mockResolvedValue(3);
  await act(async () => { mockChanged?.(); });
  await waitFor(() => expect(result.current.data).toBe(3));

  unmount();
  await waitFor(() => expect(mockSupabase.removeChannel).toHaveBeenCalledWith(mockRoom));
  client.clear();
});

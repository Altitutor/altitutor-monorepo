/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { liveTeachingApi } from '../../api/live-teaching'
import { useAppendLiveSession, useEndLiveSession, useLiveCommand, useLiveSessionState, useMoveLiveSession, useReorderLiveSession } from '../useLiveTeaching'

jest.mock('@/shared/lib/supabase/client', () => ({ getSupabaseClient: jest.fn() }))
jest.mock('../../api/live-teaching', () => ({ liveTeachingApi: { state: jest.fn(), move: jest.fn(), end: jest.fn(), append: jest.fn(), reorder: jest.fn(), command: jest.fn() } }))

it('DEV-598 does not retry live-session commands and refreshes the ended state after a conflict', async () => {
  const sessionId = '50000000-0000-0000-0000-000000000005'
  const ended = { started_at: '2026-12-18T09:00:00Z', ended_at: '2026-12-18T10:00:00Z', active_block_id: 'a5980000-0000-4000-8000-000000000008', revision: 1 }
  jest.mocked(liveTeachingApi.state).mockResolvedValue(ended)
  for (const fn of [liveTeachingApi.move, liveTeachingApi.end, liveTeachingApi.append, liveTeachingApi.reorder, liveTeachingApi.command]) jest.mocked(fn).mockRejectedValue(new Error('Session has ended'))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 1, retryDelay: 0 } } })
  client.setQueryData(['ucat', 'live-session', sessionId, 'state'], { ...ended, ended_at: null, revision: 0 })
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { result } = renderHook(() => ({ state: useLiveSessionState(sessionId), move: useMoveLiveSession(sessionId), end: useEndLiveSession(sessionId), append: useAppendLiveSession(sessionId), reorder: useReorderLiveSession(sessionId), command: useLiveCommand(sessionId) }), { wrapper })
  await act(async () => {
    await Promise.allSettled([
      result.current.move.mutateAsync({ blockId: ended.active_block_id, expectedRevision: 0 }),
      result.current.end.mutateAsync(0),
      result.current.append.mutateAsync({ placement: { resource_kind: 'skill-trainer', resource_id: 'a1000001-0000-4000-8000-000000000001' }, expectedRevision: 0 }),
      result.current.reorder.mutateAsync({ blockIds: [ended.active_block_id], expectedRevision: 0 }),
      result.current.command.mutateAsync('start'),
    ])
  })
  for (const fn of [liveTeachingApi.move, liveTeachingApi.end, liveTeachingApi.append, liveTeachingApi.reorder, liveTeachingApi.command]) expect(fn).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(result.current.state.data?.ended_at).toBe('2026-12-18T10:00:00Z'))
  client.clear()
})

/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useOnlineCastSnapshot } from '../use-online-cast-snapshot';

const mockClient = jest.fn();
const originalFetch = globalThis.fetch;
jest.mock('@/lib/supabase/client', () => ({ getSupabaseBrowserClient: () => mockClient() }));

const sessionId = 'a5980000-0000-4000-8000-000000000072';
const snapshot = {
  status: 'presented', generation: 1, blockId: 'a5980000-0000-4000-8000-000000000073', revision: 1,
  questionId: 'a5980000-0000-4000-8000-000000000074',
  ink: { generation: 1, blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', strokes: [{ region: 'prompt', tool: 'pen', colour: '#2563eb', points: [{ x: 0.2, y: 0.4 }] }] },
  content: { stem: 'Every clinician has completed safety training.', prompt: 'Which conclusion follows?', options: ['Every clinician is trained.'], stemRich: null, promptRich: null, optionsRich: [null] },
};
const response = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: jest.fn() });
  mockClient.mockReset();
  mockClient.mockImplementation(() => { throw new Error('Realtime unavailable'); });
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: originalFetch }); });

it('DEV-598 reports unavailable when the initial authorization read stalls', async () => {
  jest.spyOn(global, 'fetch').mockReturnValue(new Promise(() => {}));
  const { result, unmount } = renderHook(() => useOnlineCastSnapshot(sessionId));
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(result.current.snapshot).toBeNull();
  expect(result.current.access).toBe('unavailable');
  unmount();
});

it('DEV-598 clears a removed student on polling without a Realtime hint', async () => {
  const read = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response(snapshot)).mockResolvedValueOnce(response({}, 403));
  const { result, unmount } = renderHook(() => useOnlineCastSnapshot(sessionId));
  await act(async () => {});
  expect(result.current.snapshot?.status).toBe('presented');
  expect(result.current.snapshot?.status === 'presented' ? result.current.snapshot.ink.strokes : []).toEqual(snapshot.ink.strokes);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current.snapshot).toBeNull();
  expect(result.current.access).toBe('unavailable');
  unmount();
});

it('DEV-598 replaces old ink when the authorized question generation changes', async () => {
  const next = { ...snapshot, generation: 2, questionId: 'a5980000-0000-4000-8000-000000000075', ink: { ...snapshot.ink, generation: 2, questionId: 'a5980000-0000-4000-8000-000000000075', strokes: [] } };
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(response(snapshot)).mockResolvedValueOnce(response(next));
  const { result, unmount } = renderHook(() => useOnlineCastSnapshot(sessionId));
  await act(async () => {});
  expect(result.current.snapshot?.status === 'presented' ? result.current.snapshot.ink.strokes : []).toEqual(snapshot.ink.strokes);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(result.current.snapshot?.status === 'presented' ? result.current.snapshot.ink.strokes : null).toEqual([]);
  unmount();
});

it('DEV-598 refreshes the authorized snapshot when the private channel reconnects', async () => {
  let changeStatus: (status: string) => void = () => {};
  const channel = { on: jest.fn().mockReturnThis(), subscribe: jest.fn() };
  channel.subscribe.mockImplementation((callback: (status: string) => void) => { changeStatus = callback; return channel; });
  mockClient.mockReturnValue({ realtime: { setAuth: async () => {} }, channel: () => channel, removeChannel: async () => {} });
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(response(snapshot)).mockResolvedValueOnce(response({ status: 'waiting' }));
  const { result, unmount } = renderHook(() => useOnlineCastSnapshot(sessionId));
  await act(async () => {});
  expect(result.current.snapshot?.status).toBe('presented');
  await act(async () => { changeStatus('SUBSCRIBED'); });
  expect(result.current.snapshot?.status).toBe('waiting');
  unmount();
});

it('DEV-598 accepts only an ID-only hint and reads state from the authorized endpoint', async () => {
  let onHint: (message: unknown) => void = () => {};
  const channel = { on: jest.fn(), subscribe: jest.fn() };
  channel.on.mockImplementation((_type: string, _filter: unknown, callback: (message: unknown) => void) => { onHint = callback; return channel; });
  channel.subscribe.mockReturnValue(channel);
  mockClient.mockReturnValue({ realtime: { setAuth: async () => {} }, channel: () => channel, removeChannel: async () => {} });
  const logs = [jest.spyOn(console, 'log'), jest.spyOn(console, 'warn'), jest.spyOn(console, 'error')];
  const read = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response(snapshot)).mockResolvedValueOnce(response({ status: 'waiting' }));
  const hintId = '0e41f5a9-007a-42ee-87f8-5d9a7b4752b9';
  const { result, unmount } = renderHook(() => useOnlineCastSnapshot(sessionId));
  await act(async () => {});
  expect(result.current.snapshot?.status).toBe('presented');

  await act(async () => {
    onHint({ payload: { id: hintId, answer: 'Every clinician is trained.' } });
    onHint({ payload: { id: 'not-a-uuid' } });
    onHint({ payload: {} });
    onHint({ payload: [hintId] });
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(result.current.snapshot?.status).toBe('presented');

  await act(async () => { onHint({ payload: { id: hintId } }); });
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1]?.[0]).toBe(`/api/ucat/live-sessions/${sessionId}/online-cast`);
  expect(result.current.snapshot?.status).toBe('waiting');
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  unmount();
});

it('DEV-598 expires stalled authorization and ignores its late response without a hint', async () => {
  let finishRead: (value: Response) => void = () => {};
  const stalled = new Promise<Response>((resolve) => { finishRead = resolve; });
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(response(snapshot)).mockReturnValueOnce(stalled).mockReturnValue(new Promise(() => {}));
  const { result, unmount } = renderHook(() => useOnlineCastSnapshot(sessionId));
  await act(async () => {});
  expect(result.current.snapshot?.status).toBe('presented');
  await act(async () => { jest.advanceTimersByTime(30_000); });
  expect(result.current.snapshot).toBeNull();
  await act(async () => { finishRead(response(snapshot)); });
  expect(result.current.snapshot).toBeNull();
  unmount();
});

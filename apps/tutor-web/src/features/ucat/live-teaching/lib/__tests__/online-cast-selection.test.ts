import { createOnlineCastSelectionController, type OnlineCastSelectionState } from '../online-cast-selection'

const sessionId = 'a5980000-0000-4000-8000-000000000072'
const blockId = 'a5980000-0000-4000-8000-000000000073'
const firstId = 'a5980000-0000-4000-8000-000000000074'
const secondId = 'a5980000-0000-4000-8000-000000000075'
const moduleBlockId = 'a5980000-0000-4000-8000-000000000076'
const question = { kind: 'question' as const, sessionId, blockId, questionId: firstId }
const trainer = { kind: 'trainer' as const, sessionId, blockId, itemId: secondId, moduleBlockId }
const response = (generation: number) => ({ ok: true, json: async () => ({ generation }) }) as Response
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
async function settle() { for (let i = 0; i < 8; i += 1) await Promise.resolve() }

it('DEV-598 binds question ink to the generation returned by the authorized selection route', async () => {
  const request = jest.fn().mockResolvedValue(response(7))
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select(question)
  await settle()
  expect(request).toHaveBeenCalledWith(`/api/ucat/live-sessions/${sessionId}/online-cast`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blockId, questionId: firstId }),
  })
  expect(states).toEqual([{ status: 'pending', ink: null }, { status: 'ready', ink: { sessionId, blockId, questionId: firstId, generation: 7 } }])
})

it('DEV-598 serializes changes so an old selection cannot overwrite the latest server selection', async () => {
  const first = deferred<Response>()
  const second = deferred<Response>()
  const request = jest.fn((_url: Parameters<typeof fetch>[0], init?: RequestInit) => init?.method === 'DELETE' ? Promise.resolve({ ok: true } as Response) : init?.body === JSON.stringify({ blockId, questionId: firstId }) ? first.promise : second.promise)
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select(question)
  controller.select(trainer)
  expect(request).toHaveBeenCalledTimes(1)
  first.resolve(response(3))
  await settle()
  expect(states).toEqual([{ status: 'pending', ink: null }, { status: 'pending', ink: null }])
  expect(request).toHaveBeenCalledTimes(3)
  expect(request.mock.calls[1]).toEqual([`/api/ucat/live-sessions/${sessionId}/online-cast`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ generation: 3 }), keepalive: true }])
  expect(request.mock.calls[2]).toEqual([`/api/ucat/live-sessions/${sessionId}/online-cast/content`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'trainer', blockId, itemId: secondId, moduleBlockId }),
  }])
  second.resolve(response(4))
  await settle()
  expect(states.at(-1)).toEqual({ status: 'ready', ink: { sessionId, blockId, questionId: secondId, generation: 4 } })
})

it('DEV-598 clears old ink immediately and does not publish a stale response after leaving the selection', async () => {
  const pending = deferred<Response>()
  const request = jest.fn((_url: Parameters<typeof fetch>[0], init?: RequestInit) => init?.method === 'DELETE' ? Promise.resolve({ ok: true } as Response) : init?.body === JSON.stringify({ blockId, questionId: firstId }) ? Promise.resolve(response(5)) : pending.promise)
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select(question)
  await settle()
  controller.select(trainer)
  expect(states.at(-1)).toEqual({ status: 'pending', ink: null })
  controller.select(null)
  pending.resolve(response(6))
  await settle()
  expect(states.at(-1)).toEqual({ status: 'idle', ink: null })
  expect(request.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ generation: 5 }, { generation: 6 }])
})

it.each([401, 403, 409, 500])('DEV-598 clears ink and drops queued selection after HTTP %i', async (status) => {
  const pending = deferred<Response>()
  const request = jest.fn().mockReturnValueOnce(pending.promise)
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select(question)
  controller.select(trainer)
  pending.resolve({ ok: false, status } as Response)
  await settle()
  expect(states.at(-1)).toEqual({ status: 'unavailable', ink: null })
  expect(request).toHaveBeenCalledTimes(1)
})

it('DEV-598 clears an existing ink generation when the next selection is denied', async () => {
  const request = jest.fn((_url: Parameters<typeof fetch>[0], init?: RequestInit) => init?.method === 'DELETE' ? Promise.resolve({ ok: true } as Response) : init?.body === JSON.stringify({ blockId, questionId: firstId }) ? Promise.resolve(response(5)) : Promise.resolve({ ok: false, status: 403 } as Response))
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select(question)
  await settle()
  expect(states.at(-1)).toEqual({ status: 'ready', ink: { sessionId, blockId, questionId: firstId, generation: 5 } })
  controller.select(trainer)
  expect(states.at(-1)).toEqual({ status: 'pending', ink: null })
  await settle()
  expect(states.at(-1)).toEqual({ status: 'unavailable', ink: null })
})

it('DEV-598 rejects malformed generations and unavailable writes without enabling ink', async () => {
  for (const result of [() => Promise.resolve(response(0)), () => Promise.resolve(response(1.5)), () => Promise.resolve(response(Number.MAX_SAFE_INTEGER + 1)), () => Promise.reject(new Error('network'))]) {
    const request = jest.fn().mockImplementation(result)
    const states: OnlineCastSelectionState[] = []
    const controller = createOnlineCastSelectionController((state) => states.push(state), request)
    controller.select(question)
    await settle()
    expect(states.at(-1)).toEqual({ status: 'unavailable', ink: null })
  }
})

it.each(['file', 'video'] as const)('DEV-598 selects a Lesson %s by placement and keeps the returned generation', async (kind) => {
  const request = jest.fn().mockResolvedValue(response(7))
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select({ kind, sessionId, blockId, itemId: firstId })
  await settle()
  expect(request).toHaveBeenCalledWith(`/api/ucat/live-sessions/${sessionId}/online-cast/content`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, blockId, itemId: firstId }),
  })
  expect(states.at(-1)).toEqual({ status: 'ready', ink: { sessionId, blockId, questionId: firstId, generation: 7 } })
})

it('DEV-598 uses the Lesson route and does not publish after stop', async () => {
  const pending = deferred<Response>()
  const request = jest.fn().mockReturnValue(pending.promise)
  const states: OnlineCastSelectionState[] = []
  const controller = createOnlineCastSelectionController((state) => states.push(state), request)
  controller.select({ kind: 'lesson', sessionId, blockId, itemId: firstId })
  expect(request.mock.calls[0]).toEqual([`/api/ucat/live-sessions/${sessionId}/online-cast/content`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'lesson', blockId, itemId: firstId }),
  }])
  controller.stop()
  pending.resolve(response(8))
  await settle()
  expect(states).toEqual([{ status: 'pending', ink: null }])
})

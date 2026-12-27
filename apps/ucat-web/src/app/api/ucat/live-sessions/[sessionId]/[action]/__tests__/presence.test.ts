/** @jest-environment node */
import { POST } from '../route'

const actor = 'a5980000-0000-4000-8000-000000000005'
const sessionId = '50000000-0000-0000-0000-000000000005'
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: actor } }, error: null }) } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))
jest.mock('@/lib/ucat/practice-day-discount', () => ({ maybeGrantPracticeDayDiscount: jest.fn() }))
const send = (body: unknown) => POST(new Request('https://localhost/presence', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ sessionId, action: 'presence' }) })
beforeEach(() => { mockRpc.mockReset() })

it('DEV-598 binds student presence to the authenticated actor and revision', async () => {
  mockRpc.mockResolvedValue({ data: { revision: 5, active: true }, error: null })
  const response = await send({ action: 'enter', revision: 5 })
  expect(response.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_presence_command', { p_actor_user_id: actor, p_session_id: sessionId, p_actor_role: 'student', p_action: 'enter', p_revision: 5 })
  expect((await send({ action: 'enter', revision: 5, actor: 'another-student' })).status).toBe(400)
})

it.each([['42501', 403], ['PT409', 409]])('DEV-598 preserves student presence denial %s', async (code, status) => {
  mockRpc.mockResolvedValue({ data: null, error: { code } })
  expect((await send({ action: 'refresh', revision: 5 })).status).toBe(status)
})

it('binds a replayable student reservation to the signed-in actor', async () => {
  const requestId = 'a6860000-0000-4000-8000-000000000081'
  mockRpc.mockResolvedValue({ data: { revision: 1, active: false }, error: null })
  const response = await send({ action: 'reserve', revision: 0, requestId })
  expect(response.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_reserve_presence', {
    p_actor_user_id: actor,
    p_session_id: sessionId,
    p_actor_role: 'student',
    p_revision: 0,
    p_request_id: requestId,
  })
  expect((await send({ action: 'refresh', revision: 1, requestId })).status).toBe(400)
})

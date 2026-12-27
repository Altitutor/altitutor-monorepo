/** @jest-environment node */
import { POST } from '../route'

const actor = 'a5980000-0000-4000-8000-000000000003'
const sessionId = '50000000-0000-0000-0000-000000000005'
const mockRpc = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: actor } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockRpc }) }))
const send = (body: unknown) => POST(new Request('https://localhost/presence', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ sessionId, action: 'presence' }) })
beforeEach(() => { mockRpc.mockReset() })

it('DEV-598 binds tutor presence to the authenticated actor and revision', async () => {
  mockRpc.mockResolvedValue({ data: { revision: 5, active: true }, error: null })
  const response = await send({ action: 'enter', revision: 5 })
  expect(response.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_presence_command', { p_actor_user_id: actor, p_session_id: sessionId, p_actor_role: 'tutor', p_action: 'enter', p_revision: 5 })
  expect((await send({ action: 'enter', revision: 5, actor: 'another-tutor' })).status).toBe(400)
})

it.each([['42501', 403], ['PT409', 409]])('DEV-598 preserves tutor presence denial %s', async (code, status) => {
  mockRpc.mockResolvedValue({ data: null, error: { code } })
  expect((await send({ action: 'refresh', revision: 5 })).status).toBe(status)
})

it('binds a replayable tutor reservation to the signed-in actor', async () => {
  const requestId = 'a6860000-0000-4000-8000-000000000081'
  mockRpc.mockResolvedValue({ data: { revision: 1, active: false }, error: null })
  const response = await send({ action: 'reserve', revision: 0, requestId })
  expect(response.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_reserve_presence', {
    p_actor_user_id: actor,
    p_session_id: sessionId,
    p_actor_role: 'tutor',
    p_revision: 0,
    p_request_id: requestId,
  })
  expect((await send({ action: 'refresh', revision: 1, requestId })).status).toBe(400)
})

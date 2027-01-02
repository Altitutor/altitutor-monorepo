/** @jest-environment node */
import { DELETE } from '../route'

const claims = jest.fn()
const tutorCheck = jest.fn()
const serviceRpc = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: () => claims() }, rpc: (...args: unknown[]) => tutorCheck(...args) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (...args: unknown[]) => serviceRpc(...args) }) }))

const sessionId = 'a5980000-0000-4000-8000-000000000072'
const params = { params: Promise.resolve({ sessionId }) }
const request = (body: unknown) => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast`, { method: 'DELETE', body: JSON.stringify(body) })

beforeEach(() => {
  claims.mockReset(); tutorCheck.mockReset(); serviceRpc.mockReset()
  claims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null })
  tutorCheck.mockResolvedValue({ data: true, error: null })
})

it('DEV-598 sends only the authenticated presenter and exact generation to the clearing boundary', async () => {
  serviceRpc.mockResolvedValue({ data: true, error: null })
  const response = await DELETE(request({ generation: 3 }), params)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ cleared: true })
  expect(serviceRpc).toHaveBeenCalledWith('ucat_online_cast_clear', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_generation: 3 })
})

it('DEV-598 preserves the result of an obsolete close and rejects actor injection', async () => {
  serviceRpc.mockResolvedValue({ data: false, error: null })
  expect(await (await DELETE(request({ generation: 2 }), params)).json()).toEqual({ cleared: false })
  expect((await DELETE(request({ generation: 2, actor: 'other' }), params)).status).toBe(400)
  expect(serviceRpc).toHaveBeenCalledTimes(1)
})

it('DEV-598 denies an unauthorized presenter without reporting a successful clear', async () => {
  serviceRpc.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect((await DELETE(request({ generation: 3 }), params)).status).toBe(403)
  tutorCheck.mockResolvedValue({ data: false, error: null })
  expect((await DELETE(request({ generation: 3 }), params)).status).toBe(403)
})

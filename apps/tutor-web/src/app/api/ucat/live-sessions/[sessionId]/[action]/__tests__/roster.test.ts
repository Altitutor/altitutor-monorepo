/** @jest-environment node */
import { GET } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockRoster = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockRoster }) }))
const context = { params: Promise.resolve({ sessionId: '50000000-0000-0000-0000-000000000005', action: 'roster' }) }
const request = () => new Request('https://localhost/api/ucat/live-sessions/50000000-0000-0000-0000-000000000005/roster')
beforeEach(() => { jest.clearAllMocks(); mockClaims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }); mockTutor.mockResolvedValue({ data: true, error: null }) })

it('DEV-598 reads waiting participants for the authenticated tutor without caching', async () => {
  mockRoster.mockResolvedValue({ data: [{ id: '10000000-0000-0000-0000-000000000001', name: 'Alice Williams', role: 'student', present: true }], error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ participants: [{ id: '10000000-0000-0000-0000-000000000001', name: 'Alice Williams', role: 'student', present: true }] })
  expect(mockRoster).toHaveBeenCalledWith('ucat_live_waiting_roster', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: '50000000-0000-0000-0000-000000000005' })
})
it('DEV-598 does not disclose the waiting roster to a non-tutor', async () => {
  mockTutor.mockResolvedValue({ data: false, error: null })
  expect((await GET(request(), context)).status).toBe(403)
  expect(mockRoster).not.toHaveBeenCalled()
})
it('DEV-598 does not disclose the waiting roster to an unassigned tutor', async () => {
  mockRoster.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect((await GET(request(), context)).status).toBe(403)
})

/** @jest-environment node */
import { GET, POST } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockIssue = jest.fn()
const mockMode = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockMode }) }))
jest.mock('@altitutor/shared/ucat/live-sessions/server', () => ({ issueUcatCallTicket: (...args: unknown[]) => mockIssue(...args) }))

const context = { params: Promise.resolve({ sessionId: '50000000-0000-0000-0000-000000000005' }) }
const request = (method = 'POST') => new Request('https://localhost/api/ucat/live-sessions/50000000-0000-0000-0000-000000000005/call', { method })
const env = process.env
beforeEach(() => { jest.clearAllMocks(); process.env = { ...env, UCAT_DAILY_API_KEY: 'fixture-key' }; mockClaims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }); mockTutor.mockResolvedValue({ data: true, error: null }) })
afterAll(() => { process.env = env })
it('DEV-598 issues a private call ticket for the authenticated tutor', async () => {
  mockIssue.mockResolvedValue({ url: 'https://fixture.daily.co/ucat-workshop', token: 'fixture-token' })
  const response = await POST(request(), context)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockIssue).toHaveBeenCalledWith({ rpc: mockMode }, 'fixture-key', '50000000-0000-0000-0000-000000000005', { userId: '00000000-0000-0000-0000-000000000010', role: 'tutor' })
})
it('DEV-598 denies non-tutors before requesting a call ticket', async () => {
  mockTutor.mockResolvedValue({ data: false, error: null })
  expect((await POST(request(), context)).status).toBe(403)
  expect(mockIssue).not.toHaveBeenCalled()
})
it('DEV-598 reads online mode without a video ticket or provider key', async () => {
  delete process.env.UCAT_DAILY_API_KEY
  mockMode.mockResolvedValue({ data: { online: true, participants: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Alice Williams' }] }, error: null })
  const response = await GET(request('GET'), context)
  expect(await response.json()).toEqual({ online: true, participants: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Alice Williams' }] })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockMode).toHaveBeenCalledWith('ucat_live_call_status', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: '50000000-0000-0000-0000-000000000005', p_role: 'tutor' })
  expect(mockIssue).not.toHaveBeenCalled()
})
it('DEV-598 does not expose mode for a tutor denied by session authorization', async () => {
  mockMode.mockResolvedValue({ data: null, error: { code: '42501' } })
  const response = await GET(request('GET'), context)
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'Forbidden' })
})
it('DEV-598 distinguishes an ended call from a temporary mode failure', async () => {
  mockMode.mockResolvedValueOnce({ data: null, error: { code: 'PT409' } }).mockResolvedValueOnce({ data: null, error: { code: '08006' } })
  expect((await GET(request('GET'), context)).status).toBe(409)
  expect((await GET(request('GET'), context)).status).toBe(503)
})
it('DEV-598 does not expose provider errors', async () => {
  mockIssue.mockRejectedValue(new Error('fixture private detail'))
  const response = await POST(request(), context)
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'Session call unavailable' })
})

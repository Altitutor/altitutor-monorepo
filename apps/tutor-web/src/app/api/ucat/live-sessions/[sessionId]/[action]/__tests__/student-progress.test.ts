/** @jest-environment node */
import { GET } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockProgress = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockProgress }) }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const studentId = '10000000-0000-0000-0000-000000000001'
const context = { params: Promise.resolve({ sessionId, action: 'student-progress' }) }
const request = (student = studentId) => new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/student-progress?studentId=${student}`)
beforeEach(() => { jest.clearAllMocks(); mockClaims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000012' } }, error: null }); mockTutor.mockResolvedValue({ data: true, error: null }) })

it('DEV-598 rejects non-tutors before calling the scoped reader', async () => {
  mockTutor.mockResolvedValue({ data: false, error: null })
  expect((await GET(request(), context)).status).toBe(403)
  expect(mockProgress).not.toHaveBeenCalled()
})
it('DEV-598 rejects malformed student identifiers', async () => {
  expect((await GET(request('invalid'), context)).status).toBe(400)
  expect(mockProgress).not.toHaveBeenCalled()
})
it('DEV-598 denies a request rejected by the session assignment guard', async () => {
  mockProgress.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect((await GET(request(), context)).status).toBe(403)
})
it('DEV-598 binds the signed-in tutor, session and student and prevents caching', async () => {
  mockProgress.mockResolvedValue({ data: { sectionSummaries: [], questionAttempts: [], setAttempts: [], mockAttempts: [] }, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockProgress).toHaveBeenCalledWith('ucat_live_tutor_progress', { p_actor_user_id: '00000000-0000-0000-0000-000000000012', p_session_id: sessionId, p_student_id: studentId })
})

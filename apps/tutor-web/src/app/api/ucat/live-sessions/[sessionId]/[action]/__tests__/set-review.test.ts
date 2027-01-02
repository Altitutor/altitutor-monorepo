/** @jest-environment node */
import { GET } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockReview = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockReview }) }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const studentId = '10000000-0000-0000-0000-000000000001'
const context = { params: Promise.resolve({ sessionId, action: 'set-review' }) }
const request = (query = `blockId=${blockId}&studentId=${studentId}`) => new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/set-review?${query}`)
beforeEach(() => { jest.clearAllMocks(); mockClaims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }); mockTutor.mockResolvedValue({ data: true, error: null }) })

it('DEV-598 does not let a non-tutor request an attempt review', async () => {
  mockTutor.mockResolvedValue({ data: false, error: null })
  expect((await GET(request(), context)).status).toBe(403)
  expect(mockReview).not.toHaveBeenCalled()
})
it('DEV-598 rejects malformed attempt identifiers before querying', async () => {
  expect((await GET(request('blockId=invalid&studentId=invalid'), context)).status).toBe(400)
  expect(mockReview).not.toHaveBeenCalled()
})
it('DEV-598 does not disclose an attempt to an unassigned tutor', async () => {
  mockReview.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect((await GET(request(), context)).status).toBe(403)
})
it('DEV-598 binds live attempt details to the current session, tutor and student', async () => {
  mockReview.mockResolvedValue({ data: { questions: [] }, error: null })
  const response = await GET(request(), { params: Promise.resolve({ sessionId, action: 'current-set-review' }) })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockReview).toHaveBeenCalledWith('ucat_live_tutor_current_set', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_block_id: blockId, p_student_id: studentId })
})
it('DEV-598 scopes trainer review to the tutor, session, student and block', async () => {
  mockReview.mockResolvedValue({ data: { score: 10, itemsCompleted: 1, completed: false }, error: null })
  const response = await GET(request(), { params: Promise.resolve({ sessionId, action: 'trainer-review' }) })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockReview).toHaveBeenCalledWith('ucat_live_tutor_trainer_review', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_block_id: blockId, p_student_id: studentId })
})
it('DEV-598 does not cache attempt review responses', async () => {
  mockReview.mockResolvedValue({ data: { questions: [] }, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockReview).toHaveBeenCalledWith('ucat_live_tutor_set_review', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_block_id: blockId, p_student_id: studentId })
})

/** @jest-environment node */
import { GET } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockReview = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockReview }) }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000007'
const moduleBlockId = 'a5980000-0000-4000-8000-000000000101'
const studentId = '10000000-0000-0000-0000-000000000001'
const actor = '00000000-0000-0000-0000-000000000010'
beforeEach(() => { jest.clearAllMocks(); mockClaims.mockResolvedValue({ data: { claims: { sub: actor } }, error: null }); mockTutor.mockResolvedValue({ data: true, error: null }) })

it('DEV-598 scopes a live Lesson review to the selected occurrence and student', async () => {
  mockReview.mockResolvedValue({ data: { questions: [] }, error: null })
  const response = await GET(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/current-module-questions-review?blockId=${blockId}&moduleBlockId=${moduleBlockId}&studentId=${studentId}`), { params: Promise.resolve({ sessionId, action: 'current-module-questions-review' }) })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mockReview).toHaveBeenCalledWith('ucat_live_tutor_current_module_questions', { p_actor_user_id: actor, p_session_id: sessionId, p_block_id: blockId, p_module_block_id: moduleBlockId, p_student_id: studentId })
})

it('DEV-598 does not return a prior Lesson answer after the scoped reader denies access', async () => {
  mockReview.mockResolvedValue({ data: null, error: { code: '42501' } })
  const response = await GET(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/current-module-questions-review?blockId=${blockId}&moduleBlockId=${moduleBlockId}&studentId=${studentId}`), { params: Promise.resolve({ sessionId, action: 'current-module-questions-review' }) })
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'Not assigned to this UCAT session' })
})

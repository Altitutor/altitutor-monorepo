/** @jest-environment node */
import { POST } from '../route'

const mockClaims = jest.fn()
const mockRole = jest.fn()
const mockService = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockRole }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockService }) }))

const sessionId = 'a5980000-0000-4000-8000-000000000022'
const blockId = 'a5980000-0000-4000-8000-000000000023'
const questionId = 'a5980000-0000-4000-8000-000000000024'
const tutorId = '00000000-0000-0000-0000-000000000010'
const context = { params: Promise.resolve({ sessionId }) }
const request = (body: unknown) => new Request('http://localhost/cast', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  jest.clearAllMocks()
  mockClaims.mockResolvedValue({ data: { claims: { sub: tutorId } }, error: null })
  mockRole.mockResolvedValue({ data: true, error: null })
  mockService.mockResolvedValue({ data: 1, error: null })
})

it('DEV-598 binds the cast request to the signed-in tutor and exact session', async () => {
  const response = await POST(request({ blockId, questionId }), context)
  expect(response.status).toBe(200)
  expect(mockService).toHaveBeenCalledWith('ucat_live_cast_begin', {
    p_actor_user_id: tutorId, p_session_id: sessionId, p_block_id: blockId, p_question_id: questionId,
  })
})

it('DEV-598 rejects a forged actor and a non-tutor before accessing the cast', async () => {
  expect((await POST(request({ blockId, questionId, actor: tutorId }), context)).status).toBe(400)
  expect(mockService).not.toHaveBeenCalled()
  mockRole.mockResolvedValueOnce({ data: false, error: null })
  expect((await POST(request({ blockId, questionId }), context)).status).toBe(403)
  expect(mockService).not.toHaveBeenCalled()
})

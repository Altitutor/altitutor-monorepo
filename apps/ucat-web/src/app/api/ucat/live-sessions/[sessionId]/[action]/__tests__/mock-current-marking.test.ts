/** @jest-environment node */
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))
import { POST } from '../route'
import question from '@/lib/ucat/live-sessions/__tests__/seeded-live-marking-question.json'

const mockUser = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/practice-day-discount', () => ({ maybeGrantPracticeDayDiscount: jest.fn() }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const setId = 'f3000000-0000-4000-8000-000000000001'
const userId = '10000000-0000-0000-0000-000000000001'

it('DEV-598 marks a saved mock answer for the tutor without returning its outcome to the student', async () => {
  const answer = { kind: 'single_select', selectedOptionId: question.options[0].id }
  const responses = { [setId]: { [question.question_id]: answer } }
  mockUser.mockResolvedValue({ data: { user: { id: userId } }, error: null })
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'ucat_live_student_mock_response') return { data: { responses }, error: null }
    if (name === 'ucat_live_student_mock_current_marking') return { data: { marking_snapshot: [{ ...question, set_id: setId }], responses }, error: null }
    if (name === 'ucat_live_student_mock_record_current_marking') return { data: true, error: null }
    throw new Error('Unexpected RPC')
  })
  const request = new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/mock-response`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blockId, segment: 1, questionId: question.question_id, response: answer }) })
  const response = await POST(request, { params: Promise.resolve({ sessionId, action: 'mock-response' }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ responses })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_mock_record_current_marking', { p_actor_user_id: userId, p_session_id: sessionId, p_block_id: blockId, p_responses: responses, p_outcomes: { [setId]: { [question.question_id]: 'correct' } } })
})

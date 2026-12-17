/** @jest-environment node */
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))
import { GET, POST } from '../route'
import question from '@/lib/ucat/live-sessions/__tests__/seeded-live-marking-question.json'

const mockUser = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/practice-day-discount', () => ({ maybeGrantPracticeDayDiscount: jest.fn() }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const moduleBlockId = 'a5980000-0000-4000-8000-000000000009'
const userId = '10000000-0000-0000-0000-000000000001'

it('DEV-598 records a Lesson question score for the tutor without returning marking data to the student', async () => {
  mockUser.mockResolvedValue({ data: { user: { id: userId } }, error: null })
  const responses = { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[0].id } }
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'ucat_live_student_module_save_question_response') return { data: { responses }, error: null }
    if (name === 'ucat_live_student_module_questions_current_score_input') return { data: { marking_snapshot: [question], responses }, error: null }
    if (name === 'ucat_live_student_module_questions_record_current_score') return { data: true, error: null }
    throw new Error('Unexpected RPC')
  })
  const request = new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/module-save-question-response`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blockId, moduleBlockId, questionId: question.question_id, response: responses[question.question_id] }) })
  const response = await POST(request, { params: Promise.resolve({ sessionId, action: 'module-save-question-response' }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ responses })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_module_questions_record_current_score', { p_actor_user_id: userId, p_session_id: sessionId, p_block_id: blockId, p_module_block_id: moduleBlockId, p_responses: responses, p_score: 1, p_correct_count: 1 })
})

it('DEV-598 refreshes a missing provisional Lesson mark without returning it to the student', async () => {
  mockUser.mockResolvedValue({ data: { user: { id: userId } }, error: null })
  const responses = { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[1].id } }
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'ucat_live_student_module_question_state') return { data: { responses }, error: null }
    if (name === 'ucat_live_student_module_questions_current_score_input') return { data: { marking_snapshot: [question], responses }, error: null }
    if (name === 'ucat_live_student_module_questions_record_current_score') return { data: true, error: null }
    throw new Error('Unexpected RPC')
  })
  const response = await GET(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/module-question-state?blockId=${blockId}&moduleBlockId=${moduleBlockId}`), { params: Promise.resolve({ sessionId, action: 'module-question-state' }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ responses })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_module_questions_record_current_score', { p_actor_user_id: userId, p_session_id: sessionId, p_block_id: blockId, p_module_block_id: moduleBlockId, p_responses: responses, p_score: 0, p_correct_count: 0 })
})

it('DEV-598 keeps a saved Lesson response when provisional marking fails', async () => {
  mockUser.mockResolvedValue({ data: { user: { id: userId } }, error: null })
  const responses = { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[0].id } }
  mockRpc.mockImplementation(async (name: string) => name === 'ucat_live_student_module_save_question_response' ? { data: { responses }, error: null } : { data: null, error: { code: 'XX000' } })
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const request = new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/module-save-question-response`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blockId, moduleBlockId, questionId: question.question_id, response: responses[question.question_id] }) })
    const response = await POST(request, { params: Promise.resolve({ sessionId, action: 'module-save-question-response' }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ responses })
    expect(log).toHaveBeenCalledWith('Could not update the current Lesson question score')
  } finally { log.mockRestore() }
})

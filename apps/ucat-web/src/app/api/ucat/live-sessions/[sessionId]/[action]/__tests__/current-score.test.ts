/** @jest-environment node */
jest.mock("@/lib/ucat/live-sessions/signup-access", () => ({ liveSignupAccessFailure: async () => null }));
import { GET, POST } from '../route'
import question from '@/lib/ucat/live-sessions/__tests__/seeded-live-marking-question.json'

const mockUser = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/practice-day-discount', () => ({ maybeGrantPracticeDayDiscount: jest.fn() }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const userId = '10000000-0000-0000-0000-000000000001'
const context = { params: Promise.resolve({ sessionId, action: 'save-choice' }) }
const request = () => new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/save-choice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blockId, questionId: question.question_id, optionId: question.options[0].id }) })
beforeEach(() => { jest.clearAllMocks(); mockUser.mockResolvedValue({ data: { user: { id: userId } }, error: null }) })

it('DEV-598 records the seeded answer score without exposing marking keys to the student', async () => {
  const responses = { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[0].id } }
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'ucat_live_student_save_single_choice') return { data: { responses }, error: null }
    if (name === 'ucat_live_student_current_score_input') return { data: { marking_snapshot: [question], responses }, error: null }
    if (name === 'ucat_live_student_record_current_score') return { data: true, error: null }
    throw new Error('Unexpected RPC')
  })
  const response = await POST(request(), context)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ responses })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_record_current_score', { p_actor_user_id: userId, p_session_id: sessionId, p_block_id: blockId, p_responses: responses, p_score: 1, p_correct_count: 1 })
})

it('DEV-598 retries a pending tutor score when the student refreshes room state', async () => {
  const responses = { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[0].id } }
  const state = { active_block_id: blockId, current_attempt: { responses, score_pending: true } }
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'ucat_live_student_state') return { data: state, error: null }
    if (name === 'ucat_live_student_current_score_input') return { data: { marking_snapshot: [question], responses }, error: null }
    if (name === 'ucat_live_student_record_current_score') return { data: true, error: null }
    throw new Error('Unexpected RPC')
  })
  const response = await GET(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/state`), { params: Promise.resolve({ sessionId, action: 'state' }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(state)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_record_current_score', { p_actor_user_id: userId, p_session_id: sessionId, p_block_id: blockId, p_responses: responses, p_score: 1, p_correct_count: 1 })
})

it('DEV-598 preserves a saved answer if updating the tutor score fails', async () => {
  const responses = { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[0].id } }
  mockRpc.mockImplementation(async (name: string) => name === 'ucat_live_student_save_single_choice' ? { data: { responses }, error: null } : { data: null, error: { code: 'XX000' } })
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const response = await POST(request(), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ responses })
    expect(log).toHaveBeenCalledWith('Could not update the current live set score')
  } finally { log.mockRestore() }
})

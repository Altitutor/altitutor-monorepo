/** @jest-environment node */
import { POST } from '../route'
import question from '@/lib/ucat/live-sessions/__tests__/seeded-live-marking-question.json'

const mockUser = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))
jest.mock('@/lib/ucat/practice-day-discount', () => ({ maybeGrantPracticeDayDiscount: jest.fn() }))
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))
jest.mock('@/features/preparation/server/preparation-refresh-worker', () => ({ processPendingPreparationRefreshes: jest.fn() }))

const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const setId = 'f3000000-0000-4000-8000-000000000001'
const studentId = '10000000-0000-0000-0000-000000000002'

it('DEV-598 returns only aggregate raw mock score while the session is live', async () => {
  mockUser.mockResolvedValue({ data: { user: { id: '10000000-0000-0000-0000-000000000001' } }, error: null })
  const responses = { [setId]: { [question.question_id]: { kind: 'single_select', selectedOptionId: question.options[0].id } } }
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'ucat_live_student_mock_marking') return { data: { student_id: studentId, marking_snapshot: [{ ...question, set_id: setId }], responses, segments: [{ type: 'questions', set_id: setId, section_number: 2 }] }, error: null }
    if (name === 'ucat_live_student_mock_record_score') return { data: { id: 'a5980000-0000-4000-8000-000000000004', published_mock_id: null }, error: null }
    throw new Error('Unexpected RPC')
  })
  const request = new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/mock-finish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blockId }) })
  const response = await POST(request, { params: Promise.resolve({ sessionId, action: 'mock-finish' }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ score: 1, total: 1 })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_mock_record_score', expect.objectContaining({ p_sections: [expect.objectContaining({ set_id: setId, score: 1, total: 1, question_scores: { [question.question_id]: 1 } })] }))
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})

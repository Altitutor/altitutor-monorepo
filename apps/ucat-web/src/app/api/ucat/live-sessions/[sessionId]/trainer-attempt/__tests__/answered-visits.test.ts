/** @jest-environment node */
import { POST } from '../route'

const mockRpc = jest.fn()
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: '10000000-0000-0000-0000-000000000001' } }, error: null }) } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))

const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const moduleBlockId = 'a5980000-0000-4000-8000-000000000103'
const item = { id: 'a5980000-0000-4000-8000-000000000010', content: { passage: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The river is wide. The river is deep.' }] }] }, concept: 'river', occurrences: [{ start: 4, end: 9 }, { start: 23, end: 28 }] } }
const config = { trainer_key: 'find_concept', time_limit_seconds: 60, points_correct: 10, points_wrong: -5, streak_enabled: true, streak_multiplier_steps: [], speed_bonus_enabled: false, speed_bonus_max_points: 0, speed_bonus_window_seconds: 8 }
const state = { attempt: { id: 'live', student_id: '10000000-0000-0000-0000-000000000001', skill_trainer_id: 'a1000001-0000-4000-8000-000000000001', score: 0, streak_count: 0, item_queue_snapshot: [item.id], current_item_index: 0, current_item_started_at: '2026-01-01T00:00:00Z', progress: null, config_snapshot: config, ends_at: '2099-01-01T00:00:00Z', started_at: '2026-01-01T00:00:00Z', completed_at: null, discarded_at: null, trainer_key: 'find_concept', version: 0 }, currentItem: item, nextItem: null, remainingSeconds: 60, isExpired: false, isCompleted: false }

beforeEach(() => {
  mockRpc.mockReset()
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'find_concept' }, config, items: [item] }, error: null }
    if (name.endsWith('_start')) return { data: state, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
})

it.each([
  [{ type: 'click_passage', character_index: 4 }, true],
  [{ type: 'skip_concept' }, false],
  [{ type: 'numeric_answer', answer: 1 }, false],
])('DEV-598 counts an answered trainer visit, not a skip or unrelated action: %j', async (action, answered) => {
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, moduleBlockId, expectedVersion: 0, action }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_module_trainer_save_counted', expect.objectContaining({ p_answered: answered }))
  expect(await response.json()).not.toHaveProperty('answered_visit_count')
})

it('DEV-598 reveals only the selected correct concept range after grading', async () => {
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, moduleBlockId, expectedVersion: 0, action: { type: 'click_passage', character_index: 4 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.feedback).toBe('correct')
  expect(body.currentItem.content.occurrences).toEqual([{ start: 4, end: 9 }])
  expect(body.currentItem.content.occurrences).not.toContainEqual({ start: 23, end: 28 })
})

it('DEV-598 rejects attempts to guess private concept occurrence indexes', async () => {
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, moduleBlockId, expectedVersion: 0, action: { type: 'click_occurrence', occurrence_index: 0 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(400)
  expect(mockRpc).not.toHaveBeenCalled()
})

it('DEV-598 counts an off-target concept selection as an answered visit', async () => {
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, moduleBlockId, expectedVersion: 0, action: { type: 'click_passage', character_index: 19 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ feedback: 'incorrect', attempt: { score: -2, version: 1 } })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_module_trainer_save_counted', expect.objectContaining({ p_answered: true }))
})

it('DEV-598 sends a standalone answer to the counted save', async () => {
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'click_passage', character_index: 4 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_trainer_save_counted', expect.objectContaining({ p_answered: true }))
})

it('DEV-598 accepts a neutral word selection when the concept range starts inside that word', async () => {
  const partialItem = { ...item, content: { ...item.content, occurrences: [{ start: 5, end: 9 }, { start: 23, end: 28 }] } }
  const partialState = { ...state, currentItem: partialItem }
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'find_concept' }, config, items: [partialItem] }, error: null }
    if (name.endsWith('_start')) return { data: partialState, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, moduleBlockId, expectedVersion: 0, action: { type: 'click_passage', character_index: 4 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ feedback: 'correct', currentItem: { content: { occurrences: [{ start: 5, end: 9 }] } } })
})

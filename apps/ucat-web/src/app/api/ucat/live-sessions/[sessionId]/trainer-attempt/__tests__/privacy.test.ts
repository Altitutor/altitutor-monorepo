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
const item = { id: 'a5980000-0000-4000-8000-000000000010', content: { expression: '12 × 5', answer: 60 } }
const nextItem = { id: 'a5980000-0000-4000-8000-000000000011', content: { expression: '21 ÷ 3', answer: 7 } }
const config = { trainer_key: 'mental_maths', time_limit_seconds: 60, points_correct: 10, points_wrong: -5, streak_enabled: true, streak_multiplier_steps: [], speed_bonus_enabled: false, speed_bonus_max_points: 0, speed_bonus_window_seconds: 8 }
const state = { attempt: { id: 'live', student_id: '10000000-0000-0000-0000-000000000001', skill_trainer_id: 'a1000001-0000-4000-8000-000000000001', score: 0, streak_count: 0, item_queue_snapshot: [item.id, nextItem.id], current_item_index: 0, current_item_started_at: '2026-01-01T00:00:00Z', progress: null, config_snapshot: config, ends_at: '2099-01-01T00:00:00Z', started_at: '2026-01-01T00:00:00Z', completed_at: null, discarded_at: null, trainer_key: 'mental_maths', version: 0 }, currentItem: item, nextItem, remainingSeconds: 60, isExpired: false, isCompleted: false }

it.each([false, true])('DEV-598 live trainer start keeps marking answers and next item private (embedded: %s)', async (embedded) => {
  mockRpc.mockImplementation(async (name: string) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'mental_maths' }, config, items: [item, nextItem] }, error: null }
    if (name.endsWith('_start')) return { data: state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'start', blockId, ...(embedded ? { moduleBlockId } : {}) }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body.currentItem).toEqual({ id: item.id, content: { expression: '12 × 5' } })
  expect(body.nextItem).toBeNull()
  expect(body.attempt).not.toHaveProperty('item_queue_snapshot')
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})

it('DEV-598 grades a live answer server-side and returns feedback without the next answer', async () => {
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'mental_maths' }, config, items: [item, nextItem] }, error: null }
    if (name.endsWith('_start')) return { data: state, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'numeric_answer', answer: 60 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body).toMatchObject({ feedback: 'correct', attempt: { score: 10, version: 1 }, currentItem: { id: nextItem.id, content: { expression: '21 ÷ 3' } }, nextItem: null })
  expect(body.currentItem.content).not.toHaveProperty('answer')
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_trainer_save_counted', expect.objectContaining({ p_answered: true, p_state: expect.objectContaining({ currentItem: nextItem }) }))
})

it.each([
  ['quick_syllogism', { statement: 'All nurses are trained.', answer: true }, { statement: 'All doctors are trained.', answer: false }, { type: 'syllogism_answer', answer: true }, { statement: 'All doctors are trained.' }, 10],
  ['numpad_speed', { button_sequence: ['1', '2', '+', '3'] }, { button_sequence: ['7', '8', '+', '9'] }, { type: 'numpad_sequence', sequence: ['1', '2', '+', '3'] }, { button_sequence: ['7', '8', '+', '9'] }, 9],
  ['calculator_maths', { expression: '12 × 5', answer: 60 }, { expression: '21 ÷ 3', answer: 7 }, { type: 'numeric_answer', answer: 60 }, { expression: '21 ÷ 3' }, 10],
])('DEV-598 grades %s server-side and redacts the next item in standalone and embedded trainers', async (key, currentContent, nextContent, action, projectedContent, expectedScore) => {
  const current = { id: item.id, content: currentContent }
  const next = { id: nextItem.id, content: nextContent }
  const selectedConfig = { ...config, trainer_key: key }
  const selectedState = { ...state, currentItem: current, nextItem: next, attempt: { ...state.attempt, trainer_key: key, config_snapshot: selectedConfig } }
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key }, config: selectedConfig, items: [current, next] }, error: null }
    if (name.endsWith('_start')) return { data: selectedState, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  for (const embedded of [false, true]) {
    const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, ...(embedded ? { moduleBlockId } : {}), expectedVersion: 0, action }) }), { params: Promise.resolve({ sessionId }) })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ feedback: 'correct', attempt: { score: expectedScore, version: 1 }, currentItem: { id: next.id }, nextItem: null })
    expect(body.currentItem.content).toEqual(projectedContent)
    expect(body.attempt).not.toHaveProperty('item_queue_snapshot')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(mockRpc).toHaveBeenLastCalledWith(embedded ? 'ucat_live_student_module_trainer_save_counted' : 'ucat_live_student_trainer_save_counted', expect.objectContaining({ p_answered: true, ...(embedded ? { p_module_block_id: moduleBlockId } : {}) }))
  }
})

it('DEV-598 returns incorrect feedback even when the configured penalty is zero', async () => {
  const zeroPenaltyState = { ...state, attempt: { ...state.attempt, config_snapshot: { ...config, points_wrong: 0 } } }
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'mental_maths' }, config: zeroPenaltyState.attempt.config_snapshot, items: [item, nextItem] }, error: null }
    if (name.endsWith('_start')) return { data: zeroPenaltyState, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'numeric_answer', answer: 61 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ feedback: 'incorrect', attempt: { score: 0, version: 1 }, currentItem: { id: nextItem.id, content: { expression: '21 ÷ 3' } } })
})

it('DEV-598 scores an incorrect live concept selection without revealing target ranges', async () => {
  const conceptItem = { id: item.id, content: { passage: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The patient needs urgent care.' }] }] }, concept: 'urgency', occurrences: [{ start: 18, end: 24 }] } }
  const conceptConfig = { ...config, trainer_key: 'find_concept' }
  const conceptState = { ...state, currentItem: conceptItem, nextItem: null, attempt: { ...state.attempt, trainer_key: 'find_concept', config_snapshot: conceptConfig, item_queue_snapshot: [conceptItem.id] } }
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'find_concept' }, config: conceptConfig, items: [conceptItem] }, error: null }
    if (name.endsWith('_start')) return { data: conceptState, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'click_passage', character_index: 4 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ feedback: 'incorrect', attempt: { score: -2, version: 1 }, currentItem: { content: { occurrences: [] } } })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_trainer_save_counted', expect.objectContaining({ p_answered: true, p_expected_version: 0 }))
  const outsideWord = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'click_passage', character_index: -1 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(outsideWord.status).toBe(200)
  expect(await outsideWord.json()).toMatchObject({ feedback: 'incorrect', attempt: { score: -2 }, currentItem: { content: { occurrences: [] } } })
  expect(mockRpc).toHaveBeenLastCalledWith('ucat_live_student_trainer_save_counted', expect.objectContaining({ p_answered: true, p_expected_version: 0 }))
  const invalid = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'click_passage', character_index: -2 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(invalid.status).toBe(400)
})

it('DEV-598 grades an incorrect live word drop using the existing wrong-placement sentinel', async () => {
  const wordItem = { id: item.id, content: { passage: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The river is wide.' }] }] }, keywords: [{ id: 'waterway', text: 'river' }] } }
  const wordConfig = { ...config, trainer_key: 'find_word' }
  const wordState = { ...state, currentItem: wordItem, nextItem: null, attempt: { ...state.attempt, trainer_key: 'find_word', config_snapshot: wordConfig, item_queue_snapshot: [wordItem.id] } }
  mockRpc.mockImplementation(async (name: string, args: { p_state?: unknown }) => {
    if (name.endsWith('_content')) return { data: { student_id: state.attempt.student_id, trainer: { id: state.attempt.skill_trainer_id, key: 'find_word' }, config: wordConfig, items: [wordItem] }, error: null }
    if (name.endsWith('_start')) return { data: wordState, error: null }
    if (name.endsWith('_save_counted')) return { data: args.p_state, error: null }
    throw new Error(`Unexpected RPC: ${name}`)
  })
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'place_word', keyword_id: 'waterway', character_index: -1 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ feedback: 'incorrect', attempt: { score: -2, version: 1 } })
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_student_trainer_save_counted', expect.objectContaining({ p_answered: true }))
})

it('DEV-598 rejects word-placement offsets below the wrong-placement sentinel', async () => {
  mockRpc.mockClear()
  const response = await POST(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/trainer-attempt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'submit', blockId, expectedVersion: 0, action: { type: 'place_word', keyword_id: 'waterway', character_index: -2 } }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(400)
  expect(mockRpc).not.toHaveBeenCalled()
})

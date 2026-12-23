import type { UcatSkillTrainerKey } from '@altitutor/shared'
import type { SkillTrainerAttemptState } from '@/features/skill-trainer/types/attempt'
import { projectLiveTrainerState } from '../trainer-projection'

const passage = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The river is wide. The river is deep.' }] }] }
const config = { trainer_key: 'find_word' as const, time_limit_seconds: 60, points_correct: 10, points_wrong: -5, streak_enabled: true, streak_multiplier_steps: [], speed_bonus_enabled: false, speed_bonus_max_points: 0, speed_bonus_window_seconds: 8 }
const base: SkillTrainerAttemptState = { attempt: { id: 'live', student_id: 'student', skill_trainer_id: 'trainer', score: 12, streak_count: 1, item_queue_snapshot: ['current', 'next'], current_item_index: 0, current_item_started_at: null, progress: null, config_snapshot: config, ends_at: '2099-01-01T00:00:00Z', started_at: '2026-01-01T00:00:00Z', completed_at: null, discarded_at: null, version: 1 }, currentItem: null, nextItem: { id: 'next', content: { answer: 'private-canary' } }, remainingSeconds: 60, isExpired: false, isCompleted: false }

it.each<[UcatSkillTrainerKey, Record<string, unknown>, Record<string, unknown>]>([
  ['find_word', { passage, keywords: [{ id: 'word', text: 'river', target_sentence_index: 42 }], secret: 'private-canary' }, { passage, keywords: [{ id: 'word', text: 'river' }] }],
  ['find_concept', { passage, concept: 'waterway', occurrences: [{ start: 4, end: 9 }, { start: 23, end: 28 }], secret: 'private-canary' }, { passage, concept: 'waterway', occurrences: [] }],
  ['quick_syllogism', { statement: 'All nurses are trained.', answer: true, secret: 'private-canary' }, { statement: 'All nurses are trained.' }],
  ['mental_maths', { expression: '12 × 5', answer: 60, secret: 'private-canary' }, { expression: '12 × 5' }],
  ['numpad_speed', { button_sequence: ['1', '2', '+', '3'], expected: 'private-canary' }, { button_sequence: ['1', '2', '+', '3'] }],
  ['calculator_maths', { question: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Find the total.', secret: 'private-canary' }, { type: 'inlineMath', attrs: { latex: 'x^2', secret: 'private-canary' } }] }] }, answer: 60 }, { question: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Find the total.' }, { type: 'inlineMath', attrs: { latex: 'x^2' } }] }] } }],
])('DEV-598 %s projection includes the prompt but no marking data or prefetched item', (key, raw, expected) => {
  const state = { ...base, currentItem: { id: 'current', content: raw } }
  const projected = projectLiveTrainerState(state, key)
  expect(projected?.currentItem).toEqual({ id: 'current', content: expected })
  expect(projected?.nextItem).toBeNull()
  expect(projected?.attempt).not.toHaveProperty('item_queue_snapshot')
  expect(JSON.stringify(projected)).not.toContain('private-canary')
})

it('DEV-598 restores only previously selected concept ranges on resume', () => {
  const state: SkillTrainerAttemptState = { ...base, attempt: { ...base.attempt, progress: { type: 'find_concept', found_occurrence_indexes: [1] } }, currentItem: { id: 'current', content: { passage, concept: 'waterway', occurrences: [{ start: 4, end: 9 }, { start: 23, end: 28 }] } } }
  const projected = projectLiveTrainerState(state, 'find_concept')
  expect(projected?.currentItem?.content.occurrences).toEqual([{ start: 23, end: 28 }])
  expect(projected?.attempt.progress).toEqual({ type: 'find_concept', found_occurrence_indexes: [0] })
})

it('DEV-598 fails closed for overlapping concept targets', () => {
  const state = { ...base, currentItem: { id: 'current', content: { passage, concept: 'waterway', occurrences: [{ start: 4, end: 9 }, { start: 6, end: 10 }] } } }
  expect(projectLiveTrainerState(state, 'find_concept')).toBeNull()
})

it('DEV-598 fails closed for an unsupported rich prompt instead of returning it raw', () => {
  const state = { ...base, currentItem: { id: 'current', content: { question: { type: 'private-node', answer: 'private-canary' }, answer: 60 } } }
  expect(projectLiveTrainerState(state, 'calculator_maths')).toBeNull()
})

it('DEV-598 does not return an item after the trainer ends', () => {
  const state = { ...base, isCompleted: true, currentItem: { id: 'current', content: { expression: '12 × 5', answer: 60 } } }
  expect(projectLiveTrainerState(state, 'mental_maths')?.currentItem).toBeNull()
})

it.each([
  [[{ start: 4, end: 6 }, { start: 6, end: 9 }]],
  [[{ start: 9, end: 10 }]],
])('DEV-598 fails closed for concept ranges that neutral word clicks cannot distinguish: %j', (occurrences) => {
  const state = { ...base, currentItem: { id: 'current', content: { passage, concept: 'waterway', occurrences } } }
  expect(projectLiveTrainerState(state, 'find_concept')).toBeNull()
})

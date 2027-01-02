/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { TutorCurrentSessionWork } from '../TutorCurrentSessionWork'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
jest.mock('../TutorSessionReview', () => ({
  ...jest.requireActual('../TutorSessionReview'),
  SetReview: ({ kind, blockId }: { kind: string; blockId: string }) => <span>Review {kind} {blockId}</span>,
  TrainerReview: () => <span>Review trainer</span>,
}))

it('DEV-598 lists every session block and only offers recorded work for review', async () => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TutorCurrentSessionWork sessionId="50000000-0000-0000-0000-000000000005" studentId="10000000-0000-0000-0000-000000000001" blocks={[
      { id: 'a5980000-0000-4000-8000-000000000007', position: 0, resource_kind: 'set', resource_id: '10000000-0000-0000-0000-000000000011', visited_at: '2026-12-15T00:00:00Z' },
      { id: 'a5980000-0000-4000-8000-000000000008', position: 1, resource_kind: 'question', resource_id: '10000000-0000-0000-0000-000000000012', visited_at: null },
    ]} titles={[{ id: 'a5980000-0000-4000-8000-000000000007', title: 'Decision making' }, { id: 'a5980000-0000-4000-8000-000000000008', title: 'Reading comprehension' }]} work={[
      { student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000007', position: 0, resource_kind: 'set', label: 'Decision making', completed: false, score: null, total: null },
    ]} />))
    expect(container.textContent).toMatch(/Block 1: Decision making.*Partial.*Review set.*Block 2: Reading comprehension.*No recorded work/)
    expect(container.textContent?.match(/Review set/g)).toHaveLength(1)
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

it('DEV-598 keeps repeated Lesson occurrences separate and expands recorded nested trainer summaries', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TutorCurrentSessionWork sessionId="50000000-0000-0000-0000-000000000005" studentId="10000000-0000-0000-0000-000000000001" blocks={[
      { id: 'a5980000-0000-4000-8000-000000000021', position: 0, resource_kind: 'learning-module', resource_id: 'f2000000-0000-4000-8000-000000000001', visited_at: '2026-12-15T00:00:00Z' },
      { id: 'a5980000-0000-4000-8000-000000000022', position: 1, resource_kind: 'learning-module', resource_id: 'f2000000-0000-4000-8000-000000000001', visited_at: null },
      { id: 'a5980000-0000-4000-8000-000000000023', position: 2, resource_kind: 'mock', resource_id: 'a1000000-0000-4000-8000-000000000001', visited_at: '2026-12-15T00:00:00Z' },
    ]} titles={[]} work={[
      { student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000021', position: 0, resource_kind: 'learning-module', label: 'Decision making', completed: true, score: 2, total: 3, trainer_points: 17 },
      { student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000021', module_block_id: 'a5980000-0000-4000-8000-000000000024', position: 0, resource_kind: 'skill-trainer', label: 'Mental maths', completed: false, score: 10, total: null, items_completed: 2 },
      { student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000023', position: 2, resource_kind: 'mock', label: 'Mock', completed: false, score: null, total: null },
    ]} />))
    const blocks = container.querySelectorAll(':scope > ol > li')
    expect(blocks[0].textContent).toContain('Complete · 2 / 3 points · Skill trainer points: 17')
    expect(blocks[0].textContent).toContain('Mental maths')
    const summary = blocks[0].querySelector('details')
    expect(summary?.querySelector('summary')?.textContent).toBe('Review trainer attempt')
    expect(summary?.textContent).toContain('Score: 10')
    expect(summary?.textContent).toContain('Items completed: 2')
    expect(summary?.textContent).toContain('Partial')
    expect(blocks[1].textContent).toContain('No recorded work')
    expect(blocks[1].querySelector('details')).toBeNull()
    expect(blocks[2].textContent).toContain('Review mock a5980000-0000-4000-8000-000000000023')
  } finally {
    await act(async () => root.unmount())
  }
})

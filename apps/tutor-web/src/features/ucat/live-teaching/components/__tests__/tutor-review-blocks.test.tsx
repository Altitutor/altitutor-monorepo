/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { TutorSessionReview } from '../TutorSessionReview'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mockRows: Record<string, unknown>[] = []
const mockBlocks = [
  { id: 'a5980000-0000-4000-8000-000000000007', position: 0, resource_kind: 'set', resource_id: '10000000-0000-0000-0000-000000000011', visited_at: '2026-12-15T00:00:00Z' },
  { id: 'a5980000-0000-4000-8000-000000000008', position: 1, resource_kind: 'question', resource_id: '10000000-0000-0000-0000-000000000012', visited_at: null },
]
jest.mock('../../hooks/useLiveTeaching', () => ({
  useLiveSessionReview: () => ({ data: mockRows, isPending: false, isError: false }),
  useLiveBlocks: () => ({ data: mockBlocks, isPending: false, isError: false }),
}))
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ isPending: true, isError: false }) }))
jest.mock('../TutorStudentProgress', () => ({ TutorStudentProgress: () => null }))

it('DEV-598 shows visited and unvisited blocks independently of student work', async () => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TutorSessionReview sessionId="50000000-0000-0000-0000-000000000005" blockTitles={[{ id: mockBlocks[0].id, title: 'Decision making' }, { id: mockBlocks[1].id, title: 'Reading comprehension' }]} />))
    await act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Review student work')?.click())
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toMatch(/Block 1: Decision making · Visited.*Block 2: Reading comprehension · Unvisited/)
    expect(dialog?.textContent?.match(/No recorded student work/g)).toHaveLength(2)
    expect(dialog?.textContent).not.toContain('Review answers')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

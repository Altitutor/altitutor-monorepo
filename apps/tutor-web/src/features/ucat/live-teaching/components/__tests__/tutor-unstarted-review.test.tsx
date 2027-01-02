/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { TutorSessionReview } from '../TutorSessionReview'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
jest.mock('../../hooks/useLiveTeaching', () => ({ useLiveSessionReview: () => ({ isPending: false, isError: false, data: [
  { student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000007', position: 0, resource_kind: 'set', label: 'Decision making', completed: false, score: null, total: null },
  { student_id: '10000000-0000-0000-0000-000000000002', student_first_name: 'Bob', student_last_name: 'Taylor', block_id: 'a5980000-0000-4000-8000-000000000007', position: 0, resource_kind: 'set', label: 'Decision making', completed: null, score: null, total: null },
  { student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000008', position: 1, resource_kind: 'question', label: 'Reading comprehension', completed: null, score: null, total: null },
] }), useLiveBlocks: () => ({ data: [{ id: 'a5980000-0000-4000-8000-000000000007', position: 0, visited_at: '2026-12-15T00:00:00Z' }, { id: 'a5980000-0000-4000-8000-000000000008', position: 1, visited_at: null }], isPending: false, isError: false }) }))
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ isPending: true, isError: false }) }))
jest.mock('../TutorStudentProgress', () => ({ TutorStudentProgress: () => null }))

it('DEV-598 distinguishes unrecorded work from a partial attempt in both review dialogs', async () => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TutorSessionReview sessionId="50000000-0000-0000-0000-000000000005" />))
    await act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Review student work')?.click())
    const dialog = document.querySelector('[role="dialog"]')
    const rows = [...(dialog?.querySelectorAll('li') ?? [])]
    expect(rows).toHaveLength(3)
    expect(rows[0].textContent).toContain('Alice Williams · Block 1: Decision making · Partial')
    expect(rows[0].querySelector('summary')?.textContent).toBe('Review answers')
    expect(rows[1].textContent).toContain('Bob Taylor · Block 1: Decision making · No recorded work')
    expect(rows[2].textContent).toContain('Alice Williams · Block 2: Reading comprehension · No recorded work')
    expect(rows[1].querySelector('summary')).toBeNull()
    expect(rows[2].querySelector('summary')).toBeNull()
    await act(async () => [...rows[1].querySelectorAll('button')].find((button) => button.textContent === 'Student details')?.click())
    const studentDialog = [...document.querySelectorAll('[role="dialog"]')].at(-1)
    expect(studentDialog?.textContent).toContain('Decision making · No recorded work')
    expect(studentDialog?.querySelector('summary')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})

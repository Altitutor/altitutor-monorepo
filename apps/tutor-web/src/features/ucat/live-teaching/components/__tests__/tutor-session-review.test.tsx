/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SetReview, TutorSessionReview } from '../TutorSessionReview'
import partialReview from './tutor-partial-review.json'
import trainerReview from './tutor-trainer-review.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mockReview = jest.fn()
jest.mock('../../hooks/useLiveTeaching', () => ({ useLiveSessionReview: () => mockReview(), useLiveBlocks: () => ({ data: [{ id: 'a5980000-0000-4000-8000-000000000007', position: 0, visited_at: '2026-12-15T00:00:00Z' }, { id: 'a5980000-0000-4000-8000-000000000008', position: 1, visited_at: null }], isPending: false, isError: false }) }))
jest.mock('@tanstack/react-query', () => ({ useQuery: ({ enabled, queryKey }: { enabled: boolean; queryKey: string[] }) => enabled ? { data: queryKey.includes('trainer-review') ? trainerReview : partialReview, isPending: false, isError: false } : { data: undefined, isPending: true, isError: false } }))
jest.mock('../TutorStudentProgress', () => ({ TutorStudentProgress: ({ studentId }: { studentId: string }) => <p>Overall progress for {studentId}</p> }))
let container: HTMLDivElement
let root: Root
beforeEach(() => { mockReview.mockReturnValue({ data: [], isPending: false, isError: false }); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

it('DEV-598 expands the answered-only partial attempt while teaching', async () => {
  await act(async () => root.render(<SetReview sessionId="50000000-0000-0000-0000-000000000005" blockId="a5980000-0000-4000-8000-000000000007" studentId="10000000-0000-0000-0000-000000000001" current />))
  const details = container.querySelector('details')
  await act(async () => { if (details) { details.open = true; details.dispatchEvent(new Event('toggle')) } })
  expect(container.textContent).toContain('Student answer: yes')
  expect(container.querySelectorAll('h4')).toHaveLength(1)
})

it('DEV-598 opens an ended session review in a dialog and closes it again', async () => {
  await act(async () => root.render(<TutorSessionReview sessionId="50000000-0000-0000-0000-000000000005" />))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  const button = [...container.querySelectorAll('button')].find((element) => element.textContent === 'Review student work')
  expect(button).toBeDefined()
  await act(async () => button?.click())
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('Session review')
  expect(dialog?.textContent).toContain('No recorded student work.')
  const close = dialog?.querySelector('button')
  expect(close).not.toBeNull()
  await act(async () => close?.click())
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('DEV-598 expands a partial trainer attempt after the session ends', async () => {
  mockReview.mockReturnValue({ data: [{ student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000008', position: 0, resource_kind: 'skill-trainer', label: 'Quick syllogisms', completed: false, score: 10, total: null }], isPending: false, isError: false })
  await act(async () => root.render(<TutorSessionReview sessionId="50000000-0000-0000-0000-000000000001" />))
  const button = [...container.querySelectorAll('button')].find((element) => element.textContent === 'Review student work')
  await act(async () => button?.click())
  const dialog = document.querySelector('[role="dialog"]')
  const details = dialog?.querySelector('details')
  expect(details).not.toBeNull()
  await act(async () => { if (details) { details.open = true; details.dispatchEvent(new Event('toggle')) } })
  expect(dialog?.textContent).toContain('Score: 10')
  expect(dialog?.textContent).toContain('Items completed: 1')
  expect(details?.textContent).toContain('Partial')
})

it('DEV-598 shows only the answered question in a partial set review', async () => {
  mockReview.mockReturnValue({ data: [{ student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', block_id: 'a5980000-0000-4000-8000-000000000007', position: 0, resource_kind: 'set', label: 'Decision making', completed: false, score: null, total: null }], isPending: false, isError: false })
  await act(async () => root.render(<TutorSessionReview sessionId="50000000-0000-0000-0000-000000000005" />))
  const button = [...container.querySelectorAll('button')].find((element) => element.textContent === 'Review student work')
  await act(async () => button?.click())
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('Alice Williams · Block 1: Decision making · Partial')
  const details = dialog?.querySelector('details')
  expect(details).not.toBeNull()
  await act(async () => { if (details) { details.open = true; details.dispatchEvent(new Event('toggle')) } })
  expect(dialog?.textContent).toContain('Question 36')
  expect(dialog?.textContent).toContain('Every nurse at the clinic wears a uniform.')
  expect(dialog?.textContent).toContain('Student answer: yes')
  expect(dialog?.querySelectorAll('h4')).toHaveLength(1)
  const studentDetails = [...(dialog?.querySelectorAll('button') ?? [])].find((element) => element.textContent === 'Student details')
  await act(async () => studentDetails?.click())
  const dialogs = [...document.querySelectorAll('[role="dialog"]')]
  const studentDialog = dialogs.at(-1)
  expect(studentDialog?.textContent).toContain('Alice Williams')
  expect(studentDialog?.textContent).toContain('Decision making · Partial')
  const overall = [...(studentDialog?.querySelectorAll('[role="tab"]') ?? [])].find((element) => element.textContent === 'Overall progress')
  expect(overall).toBeDefined()
  await act(async () => overall?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
  expect(studentDialog?.textContent).toContain('Overall progress for 10000000-0000-0000-0000-000000000001')
})

/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TutorStudentProgress } from '../TutorStudentProgress'
import { StudentAttemptHistoryExplorer } from '@/features/ucat/students/progress/components/student-attempt-history-explorer'
import progress from './tutor-scoped-progress-response.json'
import detail from './tutor-scoped-set-detail-response.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) })
const mockQueries = jest.fn()
jest.mock('@tanstack/react-query', () => ({ useQuery: ({ queryKey, queryFn }: { queryKey: string[]; queryFn: () => Promise<unknown> }) => { mockQueries(queryKey, queryFn); return { data: queryKey.includes('student-set-detail') ? detail : progress, isLoading: false, isPending: false, isError: false } } }))
let container: HTMLDivElement
let root: Root
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } })
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

it('DEV-598 displays score, activity and a session-scoped section drill-down from recorded Progress data', async () => {
  await act(async () => root.render(<TutorStudentProgress sessionId="50000000-0000-0000-0000-000000000005" studentId="10000000-0000-0000-0000-000000000001" studentName="Alice Williams" />))
  expect(container.textContent).toContain('Score progress')
  expect(container.textContent).toContain('Review activity')
  expect(container.textContent).toContain('310')
  const sectionButton = [...container.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === 'View Verbal Reasoning section progress')
  expect(sectionButton).toBeDefined()
  await act(async () => sectionButton?.click())
  expect(container.textContent).toContain('1 / 44 points')
  expect(container.textContent).toContain('Reading Comprehension')
  expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Timing')).toBe(true)
  expect(container.textContent).toContain('Practice sessions')
  expect(container.textContent).toContain('Verbal Reasoning practice')
  expect(container.textContent).toContain('75% accuracy')
  expect(container.textContent).toContain('Set attempts')
  expect(container.textContent).toContain('Verbal Reasoning Full Set 1')
  expect(container.textContent).toContain('310 scaled')
  expect(container.querySelector('a[href*="/sets/"]')).toBeNull()
  const back = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Back to overall progress')
  await act(async () => back?.click())
  expect(container.textContent).toContain('Review activity')
})

it('DEV-598 opens a scoped completed set and returns to section history', async () => {
  await act(async () => root.render(<TutorStudentProgress sessionId="50000000-0000-0000-0000-000000000005" studentId="10000000-0000-0000-0000-000000000001" studentName="Alice Williams" />))
  const section = container.querySelector<HTMLButtonElement>('button[aria-label="View Verbal Reasoning section progress"]')
  await act(async () => section?.click())
  const set = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Verbal Reasoning Full Set 1'))
  expect(set).toBeDefined()
  await act(async () => set?.click())
  expect(container.textContent).toContain('Back to section progress')
  expect(container.textContent).toContain('Question attempts')
  expect(container.textContent).toContain('310')
  const query = mockQueries.mock.calls.slice().reverse().find(([key]: [string[]]) => key.includes('student-set-detail'))
  expect(query?.[0]).toEqual(['ucat', 'live-session', '50000000-0000-0000-0000-000000000005', 'student-set-detail', '10000000-0000-0000-0000-000000000001', progress.setAttempts[0].id])
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => detail })
  const previousFetch = global.fetch
  global.fetch = fetchMock as typeof fetch
  try {
    await query?.[1]()
    expect(fetchMock).toHaveBeenCalledWith(`/api/ucat/live-sessions/50000000-0000-0000-0000-000000000005/student-set-detail?studentId=10000000-0000-0000-0000-000000000001&attemptId=${progress.setAttempts[0].id}`, { cache: 'no-store' })
  } finally { global.fetch = previousFetch }
  const second = container.querySelector<HTMLButtonElement>('button[aria-label="Next question"]')
  expect(second).toBeDefined()
  await act(async () => second?.click())
  expect(container.textContent).toContain('Not answered')
  const back = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Back to section progress')
  await act(async () => back?.click())
  expect(container.textContent).toContain('Practice sessions')
})

it('DEV-598 leaves existing global set history links working', async () => {
  const attempt = progress.setAttempts[0]
  await act(async () => root.render(<StudentAttemptHistoryExplorer source="set" title="Set attempts" description="Completed sets" attempts={[attempt]} basePath="/ucat/students/10000000-0000-0000-0000-000000000001/progress" />))
  const link = container.querySelector(`a[href$="/sets/${attempt.id}"]`)
  expect(link?.textContent).toContain('Verbal Reasoning Full Set 1')
})

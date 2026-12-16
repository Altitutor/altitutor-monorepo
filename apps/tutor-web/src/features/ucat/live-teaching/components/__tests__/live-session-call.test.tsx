/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LiveSessionRoom } from '../LiveSessionRoom'
import partialReview from './tutor-partial-review.json'
import trainerReview from './tutor-trainer-review.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mockState = jest.fn()
const mockJoin = jest.fn()
const mockLeave = jest.fn()
const mockPush = jest.fn()
const mockCallMount = jest.fn()
const mockBlocks = jest.fn()
const mockProgress = jest.fn()
const mockWork = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@altitutor/ui', () => {
  const frame = ({ children }: { children: React.ReactNode }) => <div>{children}</div>
  const hidden = () => null
  const Call = ({ sessionId }: { sessionId: string }) => { jest.requireActual<typeof import('react')>('react').useEffect(() => { mockCallMount() }, []); return <div>Call for {sessionId}</div> }
  return { RichTextEditor: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').RichTextEditor, Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />, UcatSessionCall: Call, AlertDialog: hidden, AlertDialogAction: frame, AlertDialogCancel: frame, AlertDialogContent: frame, AlertDialogDescription: frame, AlertDialogFooter: frame, AlertDialogHeader: frame, AlertDialogTitle: frame, Sheet: hidden, SheetContent: frame, SheetDescription: frame, SheetHeader: frame, SheetTitle: frame }
})
jest.mock('@/features/ucat/shared/drag-list', () => ({ mergeVisibleOrderIntoFull: jest.fn(), UcatSortableList: () => null }))
jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSessions: () => ({ data: [] }) }))
jest.mock('../../api/live-teaching', () => ({ liveTeachingApi: { command: (...args: unknown[]) => mockJoin(...args) } }))
jest.mock('../LiveSessionBlocks', () => ({ LiveSessionBlocks: () => <div>Blocks</div> }))
jest.mock('../TutorSessionReview', () => ({ TutorSessionReview: () => <div>Session review</div>, SetReview: jest.requireActual<typeof import('../TutorSessionReview')>('../TutorSessionReview').SetReview, TrainerReview: jest.requireActual<typeof import('../TutorSessionReview')>('../TutorSessionReview').TrainerReview }))
jest.mock('../TutorStudentDetails', () => ({ TutorStudentDetails: ({ student, children }: { student: { name: string } | null; children: React.ReactNode }) => student ? <section aria-label="Student details">{student.name}{children}</section> : null }))
jest.mock('../LiveResourcePicker', () => ({ LiveResourcePicker: () => null, ResourcePreview: () => null, useLiveResourceOptions: () => ({ options: [], loading: false }) }))
jest.mock('../../hooks/useLiveTeaching', () => ({
  useLiveSessionState: () => mockState(), useLiveWaitingRoster: () => ({ data: [{ id: '10000000-0000-0000-0000-000000000001', name: 'Alice Williams', role: 'student', present: true }] }), useLiveStudentSetProgress: () => mockProgress(), useLiveStudentWork: () => mockWork(), useLiveSessionReview: () => ({ data: [] }), useLiveBlocks: () => mockBlocks(),
  useLiveCommand: () => ({ mutate: jest.fn(), mutateAsync: mockLeave, isPending: false }),
  useAppendLiveSession: () => ({}), useEndLiveSession: () => ({}), useMoveLiveSession: () => ({}), useReorderLiveSession: () => ({}),
}))
const sessionId = '50000000-0000-0000-0000-000000000005'
let container: HTMLDivElement
let root: Root
async function settle() { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); jest.advanceTimersByTime(0); for (let i = 0; i < 10; i++) await Promise.resolve() }) }
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockJoin.mockResolvedValue(undefined); mockBlocks.mockReturnValue({ data: [] }); mockProgress.mockReturnValue({ data: [] }); mockWork.mockReturnValue({ data: [] }); mockState.mockReturnValue({ data: null, isLoading: false, isError: false }); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove(); jest.useRealTimers() })

it('DEV-598 keeps the tutor call in the waiting room and live session', async () => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  expect(container.textContent).toContain('Waiting room')
  expect(container.textContent).toContain('Alice Williams')
  expect(container.textContent).toContain('Joined')
  mockState.mockReturnValue({ data: { active_block_id: null, ended_at: null, revision: 1 }, isLoading: false, isError: false })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  expect(container.textContent).toContain('Blocks')
  expect(mockCallMount).toHaveBeenCalledTimes(1)
})

it('DEV-598 shows the tutor the current correct and answered counts', async () => {
  const blockId = 'a5980000-0000-4000-8000-000000000003'
  mockState.mockReturnValue({ data: { active_block_id: blockId, ended_at: null, revision: 1 }, isLoading: false, isError: false })
  mockBlocks.mockReturnValue({ data: [{ id: blockId, resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000004', visited_at: null }] })
  mockProgress.mockReturnValue({ data: [{ block_id: blockId, student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', started_at: '2026-12-18T09:00:00Z', completed_at: null, question_position: 2, question_count: 44, answered_count: 1, score_points: 1, correct_count: 1, present: true }] })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.querySelector('[aria-label="Student set progress"]')?.textContent).toContain('Alice Williams: Question 2 of 44 · 1 answered · 1 / 1 correct')
  const details = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Student details')
  await act(async () => details?.click())
  expect(container.querySelector('[aria-label="Student details"]')?.textContent).toContain('Alice Williams')
  expect(container.querySelector('[aria-label="Student details"]')?.textContent).toContain('Question 2 of 44 · 1 answered · 1 / 1 correct')
})

it('DEV-598 opens an answered-only live set attempt from student details', async () => {
  const blockId = 'a5980000-0000-4000-8000-000000000007'
  const studentId = '10000000-0000-0000-0000-000000000001'
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mockState.mockReturnValue({ data: { active_block_id: blockId, ended_at: null, revision: 1 }, isLoading: false, isError: false })
  mockBlocks.mockReturnValue({ data: [{ id: blockId, resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000004', visited_at: null }] })
  mockProgress.mockReturnValue({ data: [{ block_id: blockId, student_id: studentId, student_first_name: 'Alice', student_last_name: 'Williams', started_at: '2026-12-18T09:00:00Z', completed_at: null, question_position: 36, question_count: 44, answered_count: 1, score_points: null, correct_count: null, present: true }] })
  mockWork.mockReturnValue({ data: [{ block_id: blockId, student_id: studentId, position: 0, resource_kind: 'set', label: 'Decision making', completed: false, score: null, total: null }] })
  const originalFetch = global.fetch
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => partialReview }) as Response)
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><LiveSessionRoom sessionId={sessionId} /></QueryClientProvider>)); await settle()
    const detailsButton = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Student details')
    await act(async () => detailsButton?.click())
    const details = container.querySelector('[aria-label="Student details"] details')
    expect(details).not.toBeNull()
    await act(async () => { if (details instanceof HTMLDetailsElement) { details.open = true; details.dispatchEvent(new Event('toggle')) } }); await settle()
    expect(global.fetch).toHaveBeenCalledWith(`/api/ucat/live-sessions/${sessionId}/current-set-review?studentId=${studentId}&blockId=${blockId}`, { cache: 'no-store' })
    expect(container.textContent).toContain('Student answer: yes')
    expect(container.querySelectorAll('[aria-label="Student details"] h4')).toHaveLength(1)
    await act(async () => { jest.advanceTimersByTime(5000) }); await settle()
    expect(global.fetch).toHaveBeenCalledTimes(2)
  } finally { global.fetch = originalFetch; client.clear() }
})

it('DEV-598 opens a trainer attempt from the live student roster', async () => {
  const blockId = 'a5980000-0000-4000-8000-000000000008'
  const studentId = '10000000-0000-0000-0000-000000000001'
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mockState.mockReturnValue({ data: { active_block_id: blockId, ended_at: null, revision: 1 }, isLoading: false, isError: false })
  mockBlocks.mockReturnValue({ data: [{ id: blockId, resource_kind: 'skill-trainer', resource_id: 'a1000001-0000-4000-8000-000000000001', visited_at: null }] })
  mockWork.mockReturnValue({ data: [{ block_id: blockId, student_id: studentId, position: 0, resource_kind: 'skill-trainer', label: 'Quick syllogisms', completed: false, score: 10, total: null }] })
  const originalFetch = global.fetch
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => trainerReview }) as Response)
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><LiveSessionRoom sessionId={sessionId} /></QueryClientProvider>)); await settle()
    const detailsButton = container.querySelector('[aria-label="Session students"] button') as HTMLButtonElement | null
    expect(detailsButton).not.toBeNull()
    await act(async () => detailsButton?.click())
    expect(container.querySelector('[aria-label="Student details"]')?.textContent).toContain('Current blockskill-trainer resource')
    const details = container.querySelector('[aria-label="Student details"] details')
    expect(details).not.toBeNull()
    await act(async () => { if (details instanceof HTMLDetailsElement) { details.open = true; details.dispatchEvent(new Event('toggle')) } }); await settle()
    expect(global.fetch).toHaveBeenCalledWith(`/api/ucat/live-sessions/${sessionId}/trainer-review?studentId=${studentId}&blockId=${blockId}`, { cache: 'no-store' })
    expect(container.querySelector('[aria-label="Student details"]')?.textContent).toContain('Score: 10')
    expect(container.querySelector('[aria-label="Student details"]')?.textContent).toContain('Items completed: 1')
    expect(details?.textContent).toContain('Partial')
    await act(async () => { jest.advanceTimersByTime(5000) }); await settle()
    expect(global.fetch).toHaveBeenCalledTimes(2)
  } finally { global.fetch = originalFetch; client.clear() }
})

it('DEV-598 removes the tutor call before Exit completes', async () => {
  mockLeave.mockImplementation(() => new Promise(() => undefined))
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  const exit = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Exit')
  await act(async () => exit?.click()); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

it('DEV-598 removes the tutor call for ended-session review', async () => {
  mockState.mockReturnValue({ data: { ended_at: '2026-12-18T10:30:00Z' }, isLoading: false, isError: false })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain('Session review')
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

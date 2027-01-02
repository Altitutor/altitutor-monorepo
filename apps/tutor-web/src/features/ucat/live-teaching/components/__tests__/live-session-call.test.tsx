/** @jest-environment jsdom */
import { randomUUID } from 'node:crypto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LiveSessionRoom } from '../LiveSessionRoom'
import { LiveTeachingRequestError } from '../../api/live-teaching'
import partialReview from './tutor-partial-review.json'
import trainerReview from './tutor-trainer-review.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mockState = jest.fn()
const mockJoin = jest.fn()
const mockVersion = jest.fn()
const mockLeave = jest.fn()
const mockPush = jest.fn()
const mockCallMount = jest.fn()
const mockBlocks = jest.fn()
const mockProgress = jest.fn()
const mockWork = jest.fn()
let mockStateUpdatedAt = 0
let mockInPerson = false
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@altitutor/ui', () => {
  const frame = ({ children }: { children: React.ReactNode }) => <div>{children}</div>
  const hidden = () => null
  const Call = ({ sessionId, roomUncertain, onModeChange }: { sessionId: string; roomUncertain?: boolean; onModeChange?: (mode: 'in-person') => void }) => { jest.requireActual<typeof import('react')>('react').useEffect(() => { mockCallMount(); if (mockInPerson) onModeChange?.('in-person') }, []); return <div>Call for {sessionId}{roomUncertain ? ' Uncertain' : ''}</div> }
  return { PortalJoinLinks: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').PortalJoinLinks, UcatRoomHeader: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatRoomHeader, UcatRoomColumns: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatRoomColumns, UcatPresenceSession: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatPresenceSession, useBoundedRoomAccess: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').useBoundedRoomAccess, RichTextEditor: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').RichTextEditor, Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />, UcatSessionCall: Call, AlertDialog: hidden, AlertDialogAction: frame, AlertDialogCancel: frame, AlertDialogContent: frame, AlertDialogDescription: frame, AlertDialogFooter: frame, AlertDialogHeader: frame, AlertDialogTitle: frame, Sheet: hidden, SheetContent: frame, SheetDescription: frame, SheetHeader: frame, SheetTitle: frame }
})
jest.mock('@/features/ucat/shared/drag-list', () => ({ mergeVisibleOrderIntoFull: jest.fn(), UcatSortableList: () => null }))
jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSession: () => ({ data: undefined }) }))
jest.mock('../../api/live-teaching', () => ({ LiveTeachingRequestError: jest.requireActual<typeof import('../../api/live-teaching')>('../../api/live-teaching').LiveTeachingRequestError, liveTeachingApi: { presence: async (_sessionId: string, command: { action: string }) => { if (command.action === 'version') { await mockVersion(); return { revision: 0 } }; if (command.action === 'reserve') return { revision: 1 }; if (command.action === 'leave') return mockLeave(command); await mockJoin(command); return { revision: 1 } } } }))
jest.mock('../LiveSessionBlocks', () => ({ LiveSessionBlocks: () => <div>Blocks</div> }))
jest.mock('../TutorSessionReview', () => ({ TutorSessionReview: () => <div>Session review</div>, SetReview: jest.requireActual<typeof import('../TutorSessionReview')>('../TutorSessionReview').SetReview, TrainerReview: jest.requireActual<typeof import('../TutorSessionReview')>('../TutorSessionReview').TrainerReview }))
jest.mock('../TutorStudentDetails', () => ({ TutorStudentDetails: ({ student, children }: { student: { name: string } | null; children: React.ReactNode }) => student ? <section aria-label="Student details">{student.name}{children}</section> : null }))
jest.mock('../LiveResourcePicker', () => ({ LiveResourcePicker: () => null, ResourcePreview: () => null, useLiveResourceOptions: () => ({ options: [], loading: false }) }))
jest.mock('../../hooks/useLiveTeaching', () => ({
  useLiveSessionState: () => ({ dataUpdatedAt: mockStateUpdatedAt, isFetchedAfterMount: true, ...mockState() }), useLiveWaitingRoster: () => ({ data: [{ id: '10000000-0000-0000-0000-000000000001', name: 'Alice Williams', role: 'student', present: true }, { id: '00000000-0000-0000-0000-000000000010', name: 'John Doe', role: 'tutor', present: true }] }), useLiveStudentSetProgress: () => mockProgress(), useLiveStudentWork: () => mockWork(), useLiveExerciseProgress: () => ({ data: [] }), useLiveSessionReview: () => ({ data: [] }), useLiveBlocks: () => mockBlocks(),
  useLiveCommand: () => ({ mutate: jest.fn(), mutateAsync: mockLeave, isPending: false }),
  useAppendLiveSession: () => ({}), useEndLiveSession: () => ({}), useMoveLiveSession: () => ({}), useReorderLiveSession: () => ({}),
}))
const sessionId = '50000000-0000-0000-0000-000000000005'
let container: HTMLDivElement
let root: Root
async function settle() { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); jest.advanceTimersByTime(0); for (let i = 0; i < 10; i++) await Promise.resolve() }) }
beforeEach(() => { jest.useFakeTimers(); mockStateUpdatedAt = Date.now(); mockInPerson = false; jest.clearAllMocks(); mockLeave.mockReset(); mockJoin.mockResolvedValue(undefined); mockVersion.mockReset().mockResolvedValue(undefined); mockBlocks.mockReturnValue({ data: [] }); mockProgress.mockReturnValue({ data: [] }); mockWork.mockReturnValue({ data: [] }); mockState.mockReturnValue({ data: null, isLoading: false, isError: false }); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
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
  mockBlocks.mockReturnValue({ data: [{ id: blockId, position: 0, resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000004', visited_at: null }] })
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
    expect(details?.querySelectorAll('h4')).toHaveLength(1)
    expect(details?.querySelector('h4')?.textContent).toBe('Question 36')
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

it('keeps joining status while room state is available and tutor presence is pending', async () => {
  let enterRoom: () => void = () => undefined
  mockJoin.mockImplementationOnce(() => new Promise<void>((resolve) => { enterRoom = resolve }))

  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />))
  await settle()

  expect(container.textContent).not.toContain('Could not verify session access.')
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Joining session…')
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)

  await act(async () => enterRoom())
  await settle()
  expect(container.textContent).toContain('Waiting room')
  expect(container.textContent).toContain(`Call for ${sessionId}`)
})

it('waits for fresh state after tutor presence is confirmed against a stale room cache', async () => {
  mockState.mockReturnValue({ data: null, dataUpdatedAt: Date.now() - 31_000, isFetchedAfterMount: false })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />))
  await settle()

  expect(mockJoin).toHaveBeenCalled()
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Joining session…')
  expect(container.textContent).not.toContain('Could not verify session access.')
  expect(container.querySelector('[aria-label="Tutor link"]')).toBeNull()

  mockState.mockReturnValue({ data: null, dataUpdatedAt: Date.now(), isFetchedAfterMount: true })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />))
  expect(container.textContent).toContain('Waiting room')
})

it('shows separate waiting rosters and copies the canonical portal links', async () => {
  const previousOrigin = process.env.NEXT_PUBLIC_UCAT_URL
  const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const writeText = jest.fn().mockResolvedValue(undefined)
  process.env.NEXT_PUBLIC_UCAT_URL = 'https://ucat-review.example/'
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />))
    await settle()
    expect(container.querySelector('[aria-label="Tutors"]')?.textContent).toContain('John Doe')
    expect(container.querySelector('[aria-label="Students"]')?.textContent).toContain('Alice Williams')
    const tutorLink = container.querySelector<HTMLInputElement>('[aria-label="Tutor link"]')
    const studentLink = container.querySelector<HTMLInputElement>('[aria-label="Student link"]')
    expect(tutorLink?.value).toBe(`${window.location.origin}/ucat/sessions/${sessionId}`)
    expect(studentLink?.value).toBe(`https://ucat-review.example/sessions/${sessionId}`)
    await act(async () => studentLink?.parentElement?.querySelector('button')?.click())
    expect(writeText).toHaveBeenCalledWith(studentLink?.value)
  } finally {
    if (previousOrigin === undefined) delete process.env.NEXT_PUBLIC_UCAT_URL
    else process.env.NEXT_PUBLIC_UCAT_URL = previousOrigin
    if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('DEV-598 does not mount a tutor call when the first heartbeat is unavailable', async () => {
  mockJoin.mockRejectedValue(new LiveTeachingRequestError('Unavailable', 503))
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

it('DEV-598 expires the tutor call if a heartbeat never completes', async () => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  mockJoin.mockImplementation(() => new Promise(() => undefined))
  await act(async () => jest.advanceTimersByTime(30_001)); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

it('DEV-598 closes an in-person cast during transient tutor heartbeat uncertainty', async () => {
  mockInPerson = true
  mockState.mockReturnValue({ data: { active_block_id: 'a5980000-0000-4000-8000-000000000007', ended_at: null, revision: 1 }, isLoading: false, isError: false })
  const close = jest.fn()
  const originalChannel = globalThis.BroadcastChannel
  const originalRandomUUID = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: randomUUID })
  class Channel { onmessage = null; postMessage = jest.fn(); close = close }
  globalThis.BroadcastChannel = Channel as unknown as typeof BroadcastChannel
  const open = jest.spyOn(window, 'open').mockReturnValue({ closed: false, opener: null } as Window)
  try {
    await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
    const cast = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Open cast window')
    expect(cast).toBeTruthy()
    await act(async () => cast?.click()); await settle()
    expect(container.textContent).toContain('Reopen cast window')
    mockJoin.mockRejectedValueOnce(new LiveTeachingRequestError('Unavailable', 503))
    mockStateUpdatedAt = Date.now() + 10_000
    await act(async () => jest.advanceTimersByTime(10_000)); await settle()
    expect(container.textContent).toContain(`Call for ${sessionId} Uncertain`)
    expect(container.textContent).not.toContain('cast window')
    expect(close).toHaveBeenCalled()
  } finally { open.mockRestore(); globalThis.BroadcastChannel = originalChannel; if (originalRandomUUID) Object.defineProperty(crypto, 'randomUUID', originalRandomUUID); else Reflect.deleteProperty(crypto, 'randomUUID') }
})

it('DEV-598 preserves the same tutor call during transient heartbeat failure and recovers', async () => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  const call = [...container.querySelectorAll('div')].find((node) => node.textContent === `Call for ${sessionId}`)
  expect(call).toBeTruthy()
  mockJoin.mockRejectedValueOnce(new LiveTeachingRequestError('Temporarily unavailable', 503))
  mockStateUpdatedAt = Date.now() + 10_000
  await act(async () => jest.advanceTimersByTime(10_000)); await settle()
  expect(call?.textContent).toContain('Uncertain')
  expect(mockCallMount).toHaveBeenCalledTimes(1)
  mockStateUpdatedAt = Date.now() + 10_000
  await act(async () => jest.advanceTimersByTime(10_000)); await settle()
  expect(container.contains(call ?? null)).toBe(true)
  expect(call?.textContent).not.toContain('Uncertain')
  expect(mockCallMount).toHaveBeenCalledTimes(1)
})

it('DEV-598 restores the same tutor call after a transient state failure', async () => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  mockState.mockReturnValue({ data: null, isLoading: false, isError: true, error: new LiveTeachingRequestError('Unavailable', 503) })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId} Uncertain`)
  mockStateUpdatedAt = Date.now()
  mockState.mockReturnValue({ data: null, isLoading: false, isError: false })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  expect(container.textContent).not.toContain('Uncertain')
  expect(mockCallMount).toHaveBeenCalledTimes(1)
})

it.each([401, 403, 409])('DEV-598 immediately removes the tutor call on state denial %i', async (status) => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  mockState.mockReturnValue({ data: null, isLoading: false, isError: true, error: new LiveTeachingRequestError('Denied', status) })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

it('DEV-598 preserves the tutor call during a transient state failure only until that state expires', async () => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  mockState.mockReturnValue({ data: null, isLoading: false, isError: true, error: new LiveTeachingRequestError('Unavailable', 503) })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId} Uncertain`)
  await act(async () => jest.advanceTimersByTime(30_001)); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

it.each([401, 403, 409])('DEV-598 immediately removes the tutor call on heartbeat denial %i', async (status) => {
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  mockJoin.mockRejectedValueOnce(new LiveTeachingRequestError('Denied', status))
  await act(async () => jest.advanceTimersByTime(10_000)); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

it('DEV-598 retries a transient tutor presence version failure', async () => {
  mockVersion.mockRejectedValueOnce(new LiveTeachingRequestError('Unavailable', 503))
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
  await act(async () => jest.advanceTimersByTime(10_000)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
})

it('DEV-598 returns the tutor to Sessions when leave never settles', async () => {
  mockLeave.mockImplementation(() => new Promise(() => undefined))
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  const exit = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Exit')
  await act(async () => exit?.click()); await settle()
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
  expect(mockLeave).toHaveBeenCalledWith({ action: 'leave', revision: 1 })
  expect(mockPush).toHaveBeenCalledWith('/ucat/classes')
})

it('DEV-598 exits while a tutor entry response never settles', async () => {
  mockJoin.mockImplementation(() => new Promise(() => undefined))
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  const exit = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Exit')
  await act(async () => exit?.click()); await settle()
  expect(mockLeave).toHaveBeenCalledWith({ action: 'leave', revision: 1 })
  expect(mockPush).toHaveBeenCalledWith('/ucat/classes')
})

it('DEV-598 keeps a rejoined tutor call when an earlier leave finishes late', async () => {
  let finishLeave: () => void = () => undefined
  mockLeave.mockImplementationOnce(() => new Promise<void>((resolve) => { finishLeave = resolve }))
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  const exit = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Exit')
  await act(async () => exit?.click()); await settle()
  await act(async () => root.render(null)); await settle()
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  await act(async () => finishLeave()); await settle()
  expect(container.textContent).toContain(`Call for ${sessionId}`)
  expect(mockPush).toHaveBeenCalledTimes(1)
})

it('DEV-598 removes the tutor call for ended-session review', async () => {
  mockState.mockReturnValue({ data: { ended_at: '2026-12-18T10:30:00Z' }, isLoading: false, isError: false })
  await act(async () => root.render(<LiveSessionRoom sessionId={sessionId} />)); await settle()
  expect(container.textContent).toContain('Session review')
  expect(container.textContent).not.toContain(`Call for ${sessionId}`)
})

/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { LiveSessionRoom } from '../LiveSessionRoom'
import type { LiveTrainerProgress } from '../../hooks/useLiveTeaching'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mockMove = jest.fn()
const mockRefetch = jest.fn()
const mockFirst = 'a5980000-0000-4000-8000-000000000007'
const mockSecond = 'a5980000-0000-4000-8000-000000000008'
let mockRevision = 3
const mockProgress: LiveTrainerProgress[] = [{ block_id: mockFirst, student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', started: false, completed: false, item_position: null, item_count: 5, answered_count: null, score: null, present: true }]
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@altitutor/ui', () => {
  const mockFrame = ({ children }: { children: React.ReactNode }) => <div>{children}</div>
  return {
  UcatPresenceSession: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatPresenceSession, useBoundedRoomAccess: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').useBoundedRoomAccess, Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  UcatSessionCall: () => null,
  UcatRoomHeader: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatRoomHeader,
  UcatRoomColumns: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatRoomColumns,
  AlertDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div role="alertdialog">{children}</div> : null,
  AlertDialogAction: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  AlertDialogCancel: mockFrame, AlertDialogContent: mockFrame, AlertDialogDescription: mockFrame, AlertDialogFooter: mockFrame, AlertDialogHeader: mockFrame, AlertDialogTitle: mockFrame,
  Sheet: () => null, SheetContent: mockFrame, SheetDescription: mockFrame, SheetHeader: mockFrame, SheetTitle: mockFrame,
  }
})
jest.mock('@/features/ucat/shared/drag-list', () => ({ mergeVisibleOrderIntoFull: jest.fn(), UcatSortableList: () => null }))
jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSession: () => ({ data: undefined }) }))
jest.mock('../../api/live-teaching', () => ({ LiveTeachingRequestError: jest.requireActual<typeof import('../../api/live-teaching')>('../../api/live-teaching').LiveTeachingRequestError, liveTeachingApi: { presence: async (_session: string, command: { action: string }) => ({ revision: command.action === 'version' ? 0 : 1 }) } }))
jest.mock('../LiveSessionBlocks', () => ({ LiveSessionBlocks: () => null }))
jest.mock('../TutorSessionReview', () => ({ TutorSessionReview: () => null, SetReview: () => null, TrainerReview: () => null }))
jest.mock('../TutorStudentDetails', () => ({ TutorStudentDetails: () => null }))
jest.mock('../LiveResourcePicker', () => ({ LiveResourcePicker: () => null, ResourcePreview: () => null, useLiveResourceOptions: () => ({ options: [], loading: false }) }))
jest.mock('../../hooks/useLiveTeaching', () => ({
  useLiveSessionState: () => ({ dataUpdatedAt: Date.now(), isFetchedAfterMount: true, data: { active_block_id: mockFirst, ended_at: null, revision: mockRevision }, isLoading: false, isError: false }),
  useLiveWaitingRoster: () => ({ data: [] }), useLiveStudentSetProgress: () => ({ data: [] }), useLiveStudentWork: () => ({ data: [] }), useLiveExerciseProgress: () => ({ data: mockProgress, refetch: mockRefetch }),
  useLiveBlocks: () => ({ data: [{ id: mockFirst, resource_kind: 'skill-trainer', resource_id: 'f4000000-0000-4000-8000-000000000001', visited_at: null }, { id: mockSecond, resource_kind: 'question', resource_id: 'b6fca339-3b3c-21de-c209-df157db4c55d', visited_at: null }] }),
  useLiveCommand: () => ({ mutate: jest.fn(), isPending: false }), useAppendLiveSession: () => ({}), useEndLiveSession: () => ({}), useMoveLiveSession: () => ({ mutate: mockMove }), useReorderLiveSession: () => ({}),
}))

it('DEV-598 shows answered visits and distinguishes an unknown legacy count', async () => {
  const original = mockProgress[0]
  mockProgress[0] = { ...original, started: true, item_position: 1, answered_count: 3 }
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve() })
    expect(container.querySelector('[aria-label="Student trainer progress"]')?.textContent).toContain('3 answered visits')
    mockProgress[0] = { ...mockProgress[0], answered_count: null }
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve() })
    expect(container.querySelector('[aria-label="Student trainer progress"]')?.textContent).toContain('Answered visits unavailable')
  } finally { mockProgress[0] = original; await act(async () => root.unmount()); container.remove() }
})

it('DEV-598 warns before moving a present student off an unstarted trainer', async () => {
  mockRefetch.mockResolvedValue({ data: mockProgress, isError: false })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    expect(container.querySelector('[aria-label="Student trainer progress"]')?.textContent).toContain('Alice Williams: Not started')
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Next block"]')?.click(); await Promise.resolve() })
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('1 student has not finished this block')
    expect(mockMove).not.toHaveBeenCalled()
    await act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Move anyway')?.click())
    expect(mockMove).toHaveBeenCalledWith({ blockId: mockSecond, expectedRevision: 3 })
  } finally { await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

it('DEV-598 warns for away students who started, not away unstarted or completed students', async () => {
  const base = mockProgress[0]
  mockRefetch.mockResolvedValue({ isError: false, data: [{ ...base, present: false, started: true }, { ...base, student_id: '10000000-0000-0000-0000-000000000002', present: false }, { ...base, student_id: '10000000-0000-0000-0000-000000000003', started: true, completed: true }] })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Next block"]')?.click(); await Promise.resolve() })
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('1 student has not finished this block')
    expect(mockMove).not.toHaveBeenCalled()
  } finally { await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

it('DEV-598 rejects a trainer warning confirmed after the session revision changes', async () => {
  mockRefetch.mockResolvedValue({ isError: false, data: mockProgress })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Next block"]')?.click(); await Promise.resolve() })
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('1 student has not finished this block')
    mockRevision = 4
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve() })
    await act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Move anyway')?.click())
    expect(mockMove).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('The session changed. Check student progress again before moving.')
  } finally { mockRevision = 3; await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

it('DEV-598 does not move a trainer when the progress check fails', async () => {
  mockRefetch.mockResolvedValue({ data: undefined, isError: true })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Next block"]')?.click(); await Promise.resolve() })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not check student progress. Try again.')
    expect(mockMove).not.toHaveBeenCalled()
  } finally { await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

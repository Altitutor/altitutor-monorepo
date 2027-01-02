/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { LiveSessionRoom } from '../LiveSessionRoom'
import type { LiveLessonProgress, useLiveStudentWork } from '../../hooks/useLiveTeaching'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mockMove = jest.fn()
const mockRefetch = jest.fn()
const mockFirst = 'a5980000-0000-4000-8000-000000000007'
const mockSecond = 'a5980000-0000-4000-8000-000000000008'
const mockModuleResults: NonNullable<ReturnType<typeof useLiveStudentWork>['data']> = [
  { block_id: mockFirst, position: 0, student_id: '10000000-0000-0000-0000-000000000002', student_first_name: 'Bob', student_last_name: 'Taylor', resource_kind: 'learning-module', label: 'Decision making', completed: true, score: 1, total: 2, trainer_points: 0 },
]
const mockWork: (LiveLessonProgress & { total: number | null })[] = [
  { block_id: mockFirst, module_block_id: 'a5980000-0000-4000-8000-000000000101', student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', resource_kind: 'question', label: 'Lesson question', present: true, started: true, completed: false, item_position: 1, item_count: 2, answered_count: 0, correct_count: null, score: null, total: null },
  { block_id: mockFirst, module_block_id: 'a5980000-0000-4000-8000-000000000103', student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', resource_kind: 'skill-trainer', label: 'Quick syllogisms', present: true, started: true, completed: false, item_position: 2, item_count: 4, answered_count: 2, correct_count: null, score: 10, total: null },
  { block_id: mockFirst, module_block_id: 'a5980000-0000-4000-8000-000000000101', student_id: '10000000-0000-0000-0000-000000000002', student_first_name: 'Bob', student_last_name: 'Taylor', resource_kind: 'question', label: 'Lesson question', present: false, started: true, completed: true, item_position: 2, item_count: 2, answered_count: 2, correct_count: null, score: 1, total: 2 },
]
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@altitutor/ui', () => {
  const frame = ({ children }: { children: React.ReactNode }) => <div>{children}</div>
  return { UcatRoomHeader: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatRoomHeader, UcatRoomColumns: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatRoomColumns, UcatPresenceSession: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').UcatPresenceSession, useBoundedRoomAccess: jest.requireActual<typeof import('@altitutor/ui')>('@altitutor/ui').useBoundedRoomAccess, Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />, UcatSessionCall: () => null,
    AlertDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div role="alertdialog">{children}</div> : null,
    AlertDialogAction: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
    AlertDialogCancel: frame, AlertDialogContent: frame, AlertDialogDescription: frame, AlertDialogFooter: frame, AlertDialogHeader: frame, AlertDialogTitle: frame,
    Sheet: () => null, SheetContent: frame, SheetDescription: frame, SheetHeader: frame, SheetTitle: frame }
})
jest.mock('@/features/ucat/shared/drag-list', () => ({ mergeVisibleOrderIntoFull: jest.fn(), UcatSortableList: () => null }))
jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSession: () => ({ data: undefined }) }))
jest.mock('../../api/live-teaching', () => ({ LiveTeachingRequestError: jest.requireActual<typeof import('../../api/live-teaching')>('../../api/live-teaching').LiveTeachingRequestError, liveTeachingApi: { presence: async (_session: string, command: { action: string }) => ({ revision: command.action === 'version' ? 0 : 1 }) } }))
jest.mock('../LiveSessionBlocks', () => ({ LiveSessionBlocks: () => null }))
jest.mock('../TutorSessionReview', () => ({ TutorSessionReview: () => null, SetReview: () => null, TrainerReview: () => null }))
jest.mock('../TutorStudentDetails', () => ({ TutorStudentDetails: () => null }))
jest.mock('../LiveResourcePicker', () => ({ LiveResourcePicker: () => null, ResourcePreview: () => null, useLiveResourceOptions: () => ({ options: [], loading: false }) }))
jest.mock('../../hooks/useLiveTeaching', () => ({
  useLiveSessionState: () => ({ dataUpdatedAt: Date.now(), isFetchedAfterMount: true, data: { active_block_id: mockFirst, ended_at: null, revision: 3 }, isLoading: false, isError: false }),
  useLiveWaitingRoster: () => ({ data: [] }), useLiveStudentSetProgress: () => ({ data: [] }), useLiveStudentWork: () => ({ data: [...mockModuleResults, ...mockWork] }), useLiveExerciseProgress: () => ({ data: mockWork, refetch: mockRefetch }),
  useLiveBlocks: () => ({ data: [{ id: mockFirst, resource_kind: 'learning-module', resource_id: 'f2000000-0000-4000-8000-000000000001', visited_at: null }, { id: mockSecond, resource_kind: 'question', resource_id: 'b6fca339-3b3c-21de-c209-df157db4c55d', visited_at: null }] }),
  useLiveCommand: () => ({ mutate: jest.fn(), isPending: false }), useAppendLiveSession: () => ({}), useEndLiveSession: () => ({}), useMoveLiveSession: () => ({ mutate: mockMove }), useReorderLiveSession: () => ({}),
}))

it('DEV-598 shows lesson exercise positions and warns once per unfinished student', async () => {
  mockRefetch.mockResolvedValue({ data: mockWork, isError: false })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    const work = container.querySelector('[aria-label="Lesson exercise progress"]')
    expect(work?.textContent).toContain('Alice Williams: Lesson question · Item 1 of 2 · 0 answered')
    expect(work?.textContent).toContain('Alice Williams: Quick syllogisms · Item 2 of 4 · 2 answered visits · 10 points')
    expect(work?.textContent).toContain('Bob Taylor: Lesson question · Complete · 2 answered · 1 / 2 points · Away')
    expect(work?.textContent).toContain('Bob Taylor: Learning module complete · 1 / 2 points · Skill trainer points: 0')
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Next block"]')?.click(); await Promise.resolve() })
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('1 student has not finished this block')
    expect(mockMove).not.toHaveBeenCalled()
    await act(async () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Move anyway')?.click())
    expect(mockMove).toHaveBeenCalledWith({ blockId: mockSecond, expectedRevision: 3 })
  } finally { await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

it('DEV-598 counts present unstarted and away started Lesson students once, but not away unstarted roster entries', async () => {
  const base = mockWork[0]
  mockRefetch.mockResolvedValue({ isError: false, data: [base, { ...base, module_block_id: 'a5980000-0000-4000-8000-000000000103', completed: true }, { ...base, student_id: '10000000-0000-0000-0000-000000000002', present: true, started: false }, { ...base, student_id: '10000000-0000-0000-0000-000000000003', present: false, started: false }, { ...base, student_id: '10000000-0000-0000-0000-000000000004', present: false, started: true }] })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Next block"]')?.click(); await Promise.resolve() })
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain('3 students have not finished this block')
    expect(mockMove).not.toHaveBeenCalled()
  } finally { await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

it('DEV-598 shows provisional Lesson correctness separately from points and answered count', async () => {
  const original = mockWork[0]
  mockWork[0] = { ...original, answered_count: 1, score: 1, correct_count: 1 }
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => { root.render(<LiveSessionRoom sessionId="50000000-0000-0000-0000-000000000005" />); await Promise.resolve(); await Promise.resolve() })
    expect(container.querySelector('[aria-label="Lesson exercise progress"]')?.textContent).toContain('Alice Williams: Lesson question · Item 1 of 2 · 1 answered · 1 / 1 correct · 1 point')
  } finally { mockWork[0] = original; await act(async () => root.unmount()); container.remove(); jest.clearAllMocks() }
})

'use client'

import { useEffect, useRef, useState } from 'react'
import { LogOut, Plus, Square } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Button, PortalJoinLinks, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, UcatPresenceSession, UcatRoomColumns, UcatRoomHeader, useBoundedRoomAccess } from '@altitutor/ui'
import { mergeVisibleOrderIntoFull, UcatSortableList } from '@/features/ucat/shared/drag-list'
import { useSession } from '@/features/sessions/hooks/useSessionsQuery'
import { LiveTeachingRequestError, liveTeachingApi, type LiveSessionParticipant } from '../api/live-teaching'
import { useAppendLiveSession, useEndLiveSession, useLiveBlocks, useLiveCommand, useLiveExerciseProgress, useLiveSessionState, useLiveStudentSetProgress, useLiveStudentWork, useLiveWaitingRoster, useMoveLiveSession, useReorderLiveSession } from '../hooks/useLiveTeaching'
import { LiveSessionBlocks } from './LiveSessionBlocks'
import { TutorSessionReview } from './TutorSessionReview'
import { TutorCurrentSessionWork } from './TutorCurrentSessionWork'
import { TutorStudentDetails, type TutorDetailStudent } from './TutorStudentDetails'
import { LiveResourcePicker, ResourcePreview, useLiveResourceOptions, type LiveResourceOption } from './LiveResourcePicker'
import { LiveSessionEditor } from './LiveSessionEditor'
import { LiveSessionSchedule } from './LiveSessionTiming'
import { InPersonCast, InPersonCastButton, InPersonSessionCall } from './InPersonCast'
import { OnlineCastControls } from './OnlineCast'

export function LiveSessionRoom({ sessionId }: { sessionId: string }) {
  const router = useRouter()
  const [joined, setJoined] = useState(false)
  const [exiting, setExiting] = useState(false)
  const [callMode, setCallMode] = useState<'loading' | 'online' | 'in-person' | 'error'>('loading')
  const [presenceError, setPresenceError] = useState<string | null>(null)
  const [presenceDenied, setPresenceDenied] = useState(false)
  const [presenceVerification, setPresenceVerification] = useState<{ sessionId: string; at: number } | null>(null)
  const [draft, setDraft] = useState<{ ids: string[]; upcoming: string[]; revision: number } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editingSession, setEditingSession] = useState(false)
  const [confirmStart, setConfirmStart] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [pendingMove, setPendingMove] = useState<{ blockId: string; count: number; sourceBlockId: string | null; revision: number } | null>(null)
  const [progressError, setProgressError] = useState<string | null>(null)
  const [detailStudent, setDetailStudent] = useState<TutorDetailStudent | null>(null)
  const adding = useRef(false)
  const checkingProgress = useRef(false)
  const leaving = useRef(false)
  const presenceSession = useRef<UcatPresenceSession | null>(null)
  const { data: session } = useSession(sessionId)
  const state = useLiveSessionState(sessionId)
  const presenceVerifiedAt = presenceVerification?.sessionId === sessionId ? presenceVerification.at : 0
  const roomUncertain = presenceError !== null || state.isError
  const roomDenied = presenceDenied || (state.error instanceof LiveTeachingRequestError && [401, 403, 409].includes(state.error.status))
  const roomWithinWindow = useBoundedRoomAccess(roomUncertain, Math.min(presenceVerifiedAt, state.dataUpdatedAt))
  const joining = !exiting && (!presenceVerifiedAt || !state.isFetchedAfterMount) && !roomUncertain && !roomDenied
  const preserveCall = roomUncertain && !roomDenied && roomWithinWindow && presenceVerifiedAt > 0 && state.dataUpdatedAt > 0 && state.isFetchedAfterMount
  const waitingRoster = useLiveWaitingRoster(sessionId, joined && !exiting && !state.data?.ended_at && !state.isLoading && !state.isError)
  const studentProgress = useLiveStudentSetProgress(sessionId)
  const studentWork = useLiveStudentWork(sessionId, Boolean(state.data && !state.data.ended_at))
  const end = useEndLiveSession(sessionId)
  const blocks = useLiveBlocks(sessionId)
  const activeKind = blocks.data?.find((block) => block.id === state.data?.active_block_id)?.resource_kind
  const trainerProgress = useLiveExerciseProgress(sessionId, 'trainer', activeKind === 'skill-trainer' && !state.data?.ended_at)
  const lessonProgress = useLiveExerciseProgress(sessionId, 'lesson', activeKind === 'learning-module' && !state.data?.ended_at)
  const catalog = useLiveResourceOptions(sessionId, blocks.data ?? [])
  const command = useLiveCommand(sessionId)
  const move = useMoveLiveSession(sessionId)
  const reorder = useReorderLiveSession(sessionId)
  const append = useAppendLiveSession(sessionId)

  useEffect(() => {
    let active = true
    const presence = new UcatPresenceSession((request) => liveTeachingApi.presence(sessionId, request))
    presenceSession.current = presence
    const refresh = () => {
      if (leaving.current) return
      void presence.heartbeat().then((verified) => {
        if (active && verified) { setJoined(true); setPresenceError(null); setPresenceDenied(false); setPresenceVerification({ sessionId, at: Date.now() }) }
      }).catch((error: unknown) => {
        if (active) { setJoined(false); setPresenceError(error instanceof Error ? error.message : 'Could not join this session'); setPresenceDenied(error instanceof LiveTeachingRequestError && [401, 403, 409].includes(error.status)) }
      })
    }
    refresh()
    const timer = window.setInterval(refresh, 10000)
    return () => { active = false; window.clearInterval(timer); presence.stop(); if (presenceSession.current === presence) presenceSession.current = null }
  }, [sessionId])

  useEffect(() => {
    if (!state.data?.ended_at) return
    setDraft(null)
    setPickerOpen(false)
    setConfirmEnd(false)
    setPendingMove(null)
    setDetailStudent(null)
  }, [state.data?.ended_at])

  const items = (blocks.data ?? []).map((block) => ({
    id: block.id,
    title: catalog.options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === block.resource_kind && item.id === block.resource_id)?.label ?? `${block.resource_kind} resource`,
    description: block.resource_kind,
    visited: block.visited_at !== null,
  }))
  const activeIndex = items.findIndex((item) => item.id === state.data?.active_block_id)
  const activeBlock = blocks.data?.find((block) => block.id === state.data?.active_block_id)
  const activeResource: LiveResourceOption | null = activeBlock ? catalog.options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === activeBlock.resource_kind && item.id === activeBlock.resource_id) ?? (activeBlock.resource_kind === 'question' ? { id: activeBlock.resource_id, label: 'Question', tab: 'stems', placement: { resource_kind: 'question', resource_id: activeBlock.resource_id }, children: [] } : null) : null
  const activeLessonResults = (studentWork.data ?? []).filter((item) =>
    item.block_id === activeBlock?.id && item.resource_kind === 'learning-module')
  const activeLessonExercises = (lessonProgress.data ?? []).filter((item) => item.block_id === activeBlock?.id)
  const goTo = async (blockId: string) => {
    if (!state.data || blockId === state.data.active_block_id || checkingProgress.current) return
    checkingProgress.current = true
    try {
      setProgressError(null)
      if (activeBlock?.resource_kind === 'learning-module') {
        const latest = await lessonProgress.refetch()
        if (latest.isError) { setProgressError('Could not check student progress. Try again.'); return }
        const students = new Map<string, { participating: boolean; unfinished: boolean }>()
        for (const item of latest.data ?? []) {
          if (item.block_id !== state.data.active_block_id) continue
          const previous = students.get(item.student_id) ?? { participating: false, unfinished: false }
          students.set(item.student_id, { participating: previous.participating || item.present || item.started, unfinished: previous.unfinished || !item.completed })
        }
        const unfinished = [...students.values()].filter((student) => student.participating && student.unfinished).length
        if (unfinished) { setPendingMove({ blockId, count: unfinished, sourceBlockId: state.data.active_block_id, revision: state.data.revision }); return }
      }
      if (activeBlock?.resource_kind === 'skill-trainer') {
        const latest = await trainerProgress.refetch()
        if (latest.isError) { setProgressError('Could not check student progress. Try again.'); return }
        const unfinished = (latest.data ?? []).filter((student) => student.block_id === state.data?.active_block_id && (student.present || student.started) && !student.completed).length
        if (unfinished) { setPendingMove({ blockId, count: unfinished, sourceBlockId: state.data.active_block_id, revision: state.data.revision }); return }
      }
      if (activeBlock && ['set', 'question', 'stem', 'mock'].includes(activeBlock.resource_kind)) {
        const latest = await studentProgress.refetch()
        if (latest.isError) { setProgressError('Could not check student progress. Try again.'); return }
        const unfinished = (latest.data ?? []).filter((student) => student.block_id === state.data?.active_block_id && (student.present || student.started_at !== null) && !student.completed_at).length
        if (unfinished) { setPendingMove({ blockId, count: unfinished, sourceBlockId: state.data.active_block_id, revision: state.data.revision }); return }
      }
      move.mutate({ blockId, expectedRevision: state.data.revision })
    } finally { checkingProgress.current = false }
  }
  const leave = () => {
    leaving.current = true
    setExiting(true)
    presenceSession.current?.stop()
    router.push('/ucat/classes')
  }

  const readable = !exiting && state.isFetchedAfterMount && roomWithinWindow && !roomUncertain && !roomDenied
  const waiting = !state.isLoading && readable && !state.data
  const live = readable && !!state.data && !state.data.ended_at
  const phase = state.data?.ended_at ? 'Review' : state.data ? 'Live' : waiting ? 'Waiting' : null
  const callVisible = !exiting && !state.isLoading && !state.data?.ended_at && roomWithinWindow
    && ((joined && !roomUncertain && state.isFetchedAfterMount) || preserveCall)

  return <main className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background">
    <InPersonCast sessionId={sessionId} activeBlockId={state.data?.active_block_id ?? null}
      revision={state.data?.revision ?? 0} allowed={Boolean(joined && live)}>
      <UcatRoomHeader name={session?.long_name ?? session?.short_name ?? 'UCAT session'}
        connected={readable && joined} phase={phase} startedAt={state.data?.started_at}
        participants={readable ? waitingRoster.data : undefined}>
        <InPersonCastButton />
        {live && <>
          <Button type="button" variant="outline" disabled={!joined || append.isPending || draft !== null}
            onClick={() => setPickerOpen(true)} className="max-lg:size-9 max-lg:px-0">
            <Plus aria-hidden /><span className="sr-only lg:not-sr-only">Add resource</span>
          </Button>
          <Button type="button" variant="outline" disabled={!joined || end.isPending}
            onClick={() => setConfirmEnd(true)} className="max-lg:size-9 max-lg:px-0">
            <Square aria-hidden /><span className="sr-only lg:not-sr-only">End session</span>
          </Button>
        </>}
        <Button type="button" variant="destructive" onClick={leave} disabled={exiting || command.isPending}
          className="max-lg:size-9 max-lg:px-0">
          <LogOut aria-hidden /><span className="sr-only lg:not-sr-only">Exit</span>
        </Button>
      </UcatRoomHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-5">
      <OnlineCastControls />
      {presenceError ? <p role="alert">{presenceError}</p> : null}
      {command.isError ? <p role="alert">{command.error.message}</p> : null}
      {move.isError ? <p role="alert">{move.error.message}</p> : null}
      {end.isError ? <p role="alert">{end.error.message}</p> : null}
      {progressError ? <p role="alert">{progressError}</p> : null}
      {append.isError && !pickerOpen ? <p role="alert">{append.error.message}</p> : null}
      <UcatRoomColumns waitingOnline={waiting && callMode === 'online'}
        media={callVisible ? <InPersonSessionCall sessionId={sessionId} roomUncertain={roomUncertain}
          waiting={!state.data} onModeChange={setCallMode} /> : null}
        sidebar={live && state.data ? <div className="flex min-h-0 flex-col gap-3">
          {draft ? <section aria-label="Edit blocks" className="flex min-h-0 flex-col rounded-lg border bg-card">
            <div className="space-y-1 border-b px-4 py-3">
              <h2 className="font-semibold">Edit blocks</h2>
              <p className="text-sm text-muted-foreground">Reorder or remove upcoming blocks. Visited blocks stay in the session.</p>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3">{draft.upcoming.length ? <UcatSortableList
              ids={draft.upcoming} showMoveButtons
              renderLabel={(id) => items.find((item) => item.id === id)?.title ?? 'Unavailable block'}
              onChange={(upcoming) => setDraft((current) => current ? {
                ...current, ids: mergeVisibleOrderIntoFull(current.ids, current.upcoming, upcoming), upcoming,
              } : null)}
              onRemove={(id) => setDraft((current) => current ? {
                ...current, ids: current.ids.filter((value) => value !== id), upcoming: current.upcoming.filter((value) => value !== id),
              } : null)}
            /> : <p className="text-sm text-muted-foreground">No upcoming blocks.</p>}</div>
            {reorder.isError ? <p role="alert" className="px-3">{reorder.error.message}</p> : null}
            <div className="flex justify-end gap-2 border-t p-3">
              <Button type="button" variant="outline" disabled={reorder.isPending} onClick={() => setDraft(null)}>Cancel</Button>
              <Button type="button" disabled={reorder.isPending} onClick={() => reorder.mutate({
                blockIds: draft.ids, expectedRevision: draft.revision,
              }, { onSuccess: () => setDraft(null) })}>Save</Button>
            </div>
          </section> : <>
            <LiveSessionBlocks blocks={items} activeBlockId={state.data.active_block_id} onGoToBlock={(blockId) => void goTo(blockId)}
              onEdit={() => setDraft({ ids: items.map((item) => item.id), upcoming: items.filter((item) => !item.visited).map((item) => item.id), revision: state.data?.revision ?? 0 })}
              disabled={!joined || move.isPending || reorder.isPending} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" aria-label="Previous block" disabled={!joined || move.isPending || activeIndex <= 0}
                onClick={() => void goTo(items[activeIndex - 1].id)}>Previous</Button>
              <Button type="button" variant="outline" aria-label="Next block" disabled={!joined || move.isPending || activeIndex < 0 || activeIndex >= items.length - 1}
                onClick={() => void goTo(items[activeIndex + 1].id)}>Next</Button>
            </div>
          </>}
        </div> : null}>
        {state.isLoading ? <p role="status">Loading session…</p> :
          joining ? <p role="status">Joining session…</p> :
          !roomWithinWindow || roomDenied ? <p role="alert">Could not verify session access.</p> :
          state.isError ? <p role="alert">Could not load the session.</p> :
          !state.data ? <section className="space-y-4 rounded-xl border bg-card p-5">
            <h2 className="text-lg font-semibold">Waiting room</h2>
            {session?.start_at && session.end_at ? <LiveSessionSchedule start={session.start_at} end={session.end_at} /> : null}
            {callMode === 'in-person' && session?.class_room ? <p className="text-sm text-muted-foreground">{session.class_room}</p> : null}
            {!joined || waitingRoster.isPending ? <p role="status">Loading participants…</p> :
              waitingRoster.isError ? <p role="alert">Could not load participants.</p> :
              <WaitingRoster participants={waitingRoster.data ?? []} />}
            <WaitingJoinLinks sessionId={sessionId} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={!joined || exiting} onClick={() => setEditingSession(true)}>Edit session</Button>
              <Button type="button" disabled={!joined || command.isPending} onClick={() => setConfirmStart(true)}>Start session</Button>
            </div>
          </section> : state.data.ended_at ? <TutorSessionReview sessionId={sessionId} blockTitles={items} /> : <section aria-label="Current block" className="flex shrink-0 flex-col gap-4 rounded-lg border p-6"><h2 className="text-lg font-semibold">{items[activeIndex]?.title ?? 'No current block'}</h2>{blocks.isLoading ? <p role="status">Loading current block…</p> : activeResource ? <div className={`flex shrink-0 flex-col ${['set', 'stem', 'question', 'mock'].includes(activeBlock?.resource_kind ?? '') ? 'h-[36rem]' : 'h-[32rem]'}`}><ResourcePreview key={activeBlock?.id} item={activeResource} sessionId={sessionId} options={catalog.options} live allowInk={joined && !exiting} blockId={activeBlock?.id} /></div> : activeBlock ? <p role="alert">This block is unavailable.</p> : null}{activeBlock && ['set', 'question', 'stem', 'mock'].includes(activeBlock.resource_kind) ? <section aria-label="Student set progress" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Student progress</h3>{studentProgress.isError ? <p role="alert">Could not load student progress.</p> : (studentProgress.data ?? []).filter((student) => student.block_id === activeBlock.id).map((student) => <p key={student.student_id} className="text-sm">{student.student_first_name} {student.student_last_name}: {student.completed_at ? `Complete${student.score_points === null ? '' : ` · ${student.score_points} / ${student.total_points} points`}` : student.started_at ? `${student.question_position === null ? 'In progress' : `Question ${student.question_position} of ${student.question_count ?? 0}`} · ${student.answered_count} answered${student.correct_count === null || (activeBlock.resource_kind === 'mock' && !student.marked_count) ? '' : ` · ${student.correct_count} / ${activeBlock.resource_kind === 'mock' ? student.marked_count : student.answered_count} correct`}` : 'Not started'}{student.present ? '' : ' · Away'} <Button type="button" variant="link" onClick={() => setDetailStudent({ id: student.student_id, name: `${student.student_first_name} ${student.student_last_name}` })}>Student details</Button></p>)}</section> : null}{activeBlock?.resource_kind === 'skill-trainer' ? <section aria-label="Student trainer progress" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Student progress</h3>{trainerProgress.isPending ? <p role="status">Loading student progress…</p> : trainerProgress.isError ? <p role="alert">Could not load student progress.</p> : (trainerProgress.data ?? []).filter((student) => student.block_id === activeBlock.id).map((student) => <p key={student.student_id} className="text-sm">{student.student_first_name} {student.student_last_name}: {student.completed ? `Complete${student.score === null ? '' : ` · ${student.score} points`}` : student.started ? `${student.item_position === null ? 'In progress' : `Item ${student.item_position} of ${student.item_count ?? 0}`}${student.score === null ? '' : ` · ${student.score} points`}` : 'Not started'}{student.started ? student.answered_count == null ? ' · Answered visits unavailable' : ` · ${student.answered_count} answered visits` : ''}{student.present ? '' : ' · Away'}</p>)}</section> : null}{activeBlock?.resource_kind === 'learning-module' ? <section aria-label="Lesson exercise progress" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Learning module progress</h3>
          {studentWork.isError ? <p role="alert">Could not load learning module results.</p> : activeLessonResults.map((item) => (
            <p key={item.student_id} className="text-sm">
              {item.student_first_name} {item.student_last_name}: Learning module complete
              {item.score === null ? '' : ` · ${item.score} / ${item.total} points`}
              {item.trainer_points == null ? '' : ` · Skill trainer points: ${item.trainer_points}`}
            </p>
          ))}
          {lessonProgress.isPending ? <p role="status">Loading student progress…</p> : lessonProgress.isError ? <p role="alert">Could not load student progress.</p> : activeLessonExercises.length ? activeLessonExercises.map((item) => <p key={`${item.student_id}-${item.module_block_id}`} className="text-sm">{item.student_first_name} {item.student_last_name}: {item.label} · {item.completed ? 'Complete' : item.started ? item.item_position === null ? 'In progress' : `Item ${item.item_position} of ${item.item_count ?? 0}` : 'Not started'}{!item.started ? '' : item.answered_count == null ? item.resource_kind === 'skill-trainer' ? ' · Answered visits unavailable' : '' : ` · ${item.answered_count} ${item.resource_kind === 'skill-trainer' ? 'answered visits' : 'answered'}`}{item.correct_count == null || item.answered_count === null ? '' : ` · ${item.correct_count} / ${item.answered_count} correct`}{item.score === null ? '' : (() => { const total = studentWork.data?.find((work) => work.block_id === item.block_id && work.module_block_id === item.module_block_id && work.student_id === item.student_id)?.total; return ` · ${item.score}${total == null ? '' : ` / ${total}`} point${item.score === 1 && total == null ? '' : 's'}` })()}{item.present ? '' : ' · Away'}</p>) : activeLessonResults.length === 0 ? <p>No student exercise progress.</p> : null}</section> : null}<section aria-label="Session students" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Students</h3>{waitingRoster.isPending ? <p role="status">Loading students…</p> : waitingRoster.isError ? <p role="alert">Could not load students.</p> : (waitingRoster.data ?? []).filter((participant) => participant.role === 'student').map((participant) => <p key={participant.id} className="text-sm">{participant.name} · {participant.present ? 'Joined' : 'Away'} <Button type="button" variant="link" onClick={() => setDetailStudent({ id: participant.id, name: participant.name })}>Student details</Button></p>)}</section></section>}
      </UcatRoomColumns>
      {editingSession ? <LiveSessionEditor sessionId={sessionId} onClose={() => setEditingSession(false)} /> : null}
      <TutorStudentDetails sessionId={sessionId} student={detailStudent} onClose={() => setDetailStudent(null)}>{detailStudent ? <div className="space-y-2"><h3 className="font-semibold">Current block</h3>{(!activeBlock || !['set', 'question', 'stem', 'mock'].includes(activeBlock.resource_kind)) ? <p>{items[activeIndex]?.title ?? 'No current block'}</p> : null}{(studentProgress.data ?? []).filter((item) => item.student_id === detailStudent.id && item.block_id === state.data?.active_block_id).map((item) => <p key={item.block_id}>{items[activeIndex]?.title ?? 'Set'} · {item.completed_at ? `Complete${item.score_points === null ? '' : ` · ${item.score_points} / ${item.total_points} points`}` : item.started_at ? `${item.question_position === null ? 'In progress' : `Question ${item.question_position} of ${item.question_count ?? 0}`} · ${item.answered_count} answered${item.correct_count === null || (activeBlock?.resource_kind === 'mock' && !item.marked_count) ? '' : ` · ${item.correct_count} / ${activeBlock?.resource_kind === 'mock' ? item.marked_count : item.answered_count} correct`}` : 'Not started'}</p>)}<h3 className="font-semibold">Session work</h3>{studentWork.isPending || blocks.isLoading ? <p role="status">Loading session work…</p> : studentWork.isError || blocks.isError ? <p role="alert">Could not load session work.</p> : <TutorCurrentSessionWork sessionId={sessionId} studentId={detailStudent.id} blocks={blocks.data ?? []} titles={items} work={studentWork.data ?? []} />}</div> : null}</TutorStudentDetails>
      <AlertDialog open={confirmStart && waiting} onOpenChange={setConfirmStart}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start the session?</AlertDialogTitle>
            <AlertDialogDescription>Everyone in the waiting room will move to the first block.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep waiting</AlertDialogCancel>
            <AlertDialogAction onClick={() => command.mutate('start')}>Start session</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmEnd} onOpenChange={setConfirmEnd}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>End session?</AlertDialogTitle><AlertDialogDescription>Everyone will leave the live work and see the session review. Unfinished work will remain partial.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep teaching</AlertDialogCancel><AlertDialogAction onClick={() => { if (state.data) end.mutate(state.data.revision); setConfirmEnd(false) }}>End session</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
      <AlertDialog open={pendingMove !== null} onOpenChange={(open) => { if (!open) setPendingMove(null) }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Students are still working</AlertDialogTitle><AlertDialogDescription>{pendingMove?.count} {pendingMove?.count === 1 ? 'student has' : 'students have'} not finished this block. Moving changes the current block for everyone.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Stay on block</AlertDialogCancel><AlertDialogAction onClick={() => { if (pendingMove && state.data && !state.data.ended_at && state.data.active_block_id === pendingMove.sourceBlockId && state.data.revision === pendingMove.revision) { move.mutate({ blockId: pendingMove.blockId, expectedRevision: pendingMove.revision }) } else { setProgressError('The session changed. Check student progress again before moving.') } setPendingMove(null) }}>Move anyway</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
      <Sheet open={pickerOpen} onOpenChange={(open) => { if (!append.isPending) setPickerOpen(open) }}><SheetContent className="flex h-full w-full flex-col sm:max-w-3xl"><SheetHeader><SheetTitle>Add resource</SheetTitle><SheetDescription>Add a Lesson or resource to the end of this session.</SheetDescription></SheetHeader><div className="min-h-0 flex-1 overflow-auto py-4">{append.isError ? <p role="alert">{append.error.message}</p> : append.isSuccess ? <p role="status">Added to session.</p> : null}<LiveResourcePicker sessionId={sessionId} onAdd={(placement) => {
        if (!state.data || adding.current) return
        adding.current = true
        append.mutate({ placement, expectedRevision: state.data.revision }, { onSettled: () => { adding.current = false } })
      }} /></div></SheetContent></Sheet>
    </div>
    </InPersonCast>
  </main>
}

function WaitingJoinLinks({ sessionId }: { sessionId: string }) {
  const studentOrigin = (process.env.NEXT_PUBLIC_UCAT_URL || process.env.NEXT_PUBLIC_UCAT_APP_ORIGIN ||
    (process.env.NODE_ENV === 'development' ? 'http://localhost:3004' : 'https://ucat.altitutor.com')).replace(/\/+$/, '')
  const id = encodeURIComponent(sessionId)
  return (
    <PortalJoinLinks
      tutorJoinUrl={`${window.location.origin}/ucat/sessions/${id}`}
      studentJoinUrl={`${studentOrigin}/sessions/${id}`}
      description="Share these links with people assigned to this session. They sign in before entering."
    />
  )
}

function WaitingRoster({ participants }: { participants: LiveSessionParticipant[] }) {
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2">
      {(['tutor', 'student'] as const).map((role) => {
        const label = role === 'tutor' ? 'Tutors' : 'Students'
        const roster = participants.filter((participant) => participant.role === role)
        return (
          <section key={role} className="space-y-2">
            <h3 className="text-sm font-medium">{label}</h3>
            {roster.length ? (
              <ul aria-label={label} className="space-y-2">
                {roster.map((participant) => (
                  <li key={participant.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                    <span className="break-words">{participant.name}</span>
                    <span className={participant.present ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>
                      {participant.present ? 'Joined' : 'Not joined'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No {label.toLowerCase()} assigned.</p>}
          </section>
        )
      })}
    </div>
  )
}

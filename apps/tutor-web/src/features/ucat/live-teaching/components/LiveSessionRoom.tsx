'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, useBoundedRoomAccess } from '@altitutor/ui'
import { mergeVisibleOrderIntoFull, UcatSortableList } from '@/features/ucat/shared/drag-list'
import { useSessions } from '@/features/sessions/hooks/useSessionsQuery'
import { LiveTeachingRequestError, liveTeachingApi } from '../api/live-teaching'
import { useAppendLiveSession, useEndLiveSession, useLiveBlocks, useLiveCommand, useLiveExerciseProgress, useLiveSessionState, useLiveStudentSetProgress, useLiveStudentWork, useLiveWaitingRoster, useMoveLiveSession, useReorderLiveSession } from '../hooks/useLiveTeaching'
import { LiveSessionBlocks } from './LiveSessionBlocks'
import { SetReview, TrainerReview, TutorSessionReview } from './TutorSessionReview'
import { TutorStudentDetails, type TutorDetailStudent } from './TutorStudentDetails'
import { LiveResourcePicker, ResourcePreview, useLiveResourceOptions, type LiveResourceOption } from './LiveResourcePicker'
import { LiveSessionEditor } from './LiveSessionEditor'
import { LiveSessionElapsed, LiveSessionSchedule } from './LiveSessionTiming'
import { InPersonCast, InPersonSessionCall } from './InPersonCast'

export function LiveSessionRoom({ sessionId }: { sessionId: string }) {
  const router = useRouter()
  const [joined, setJoined] = useState(false)
  const [exiting, setExiting] = useState(false)
  const [presenceError, setPresenceError] = useState<string | null>(null)
  const [presenceDenied, setPresenceDenied] = useState(false)
  const [presenceVerification, setPresenceVerification] = useState<{ sessionId: string; at: number } | null>(null)
  const [draft, setDraft] = useState<{ ids: string[]; upcoming: string[]; revision: number } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editingSession, setEditingSession] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [pendingMove, setPendingMove] = useState<{ blockId: string; count: number; sourceBlockId: string | null; revision: number } | null>(null)
  const [progressError, setProgressError] = useState<string | null>(null)
  const [detailStudent, setDetailStudent] = useState<TutorDetailStudent | null>(null)
  const adding = useRef(false)
  const checkingProgress = useRef(false)
  const leaving = useRef(false)
  const pendingHeartbeat = useRef<{ sessionId: string; promise: Promise<{ message: string; denied: boolean } | null> } | null>(null)
  const sessions = useSessions()
  const state = useLiveSessionState(sessionId)
  const presenceVerifiedAt = presenceVerification?.sessionId === sessionId ? presenceVerification.at : 0
  const roomUncertain = presenceError !== null || state.isError
  const roomDenied = presenceDenied || (state.error instanceof LiveTeachingRequestError && [401, 403, 409].includes(state.error.status))
  const roomWithinWindow = useBoundedRoomAccess(roomUncertain, Math.min(presenceVerifiedAt, state.dataUpdatedAt))
  const preserveCall = roomUncertain && !roomDenied && roomWithinWindow && presenceVerifiedAt > 0 && state.dataUpdatedAt > 0 && state.isFetchedAfterMount
  const waitingRoster = useLiveWaitingRoster(sessionId, joined && !exiting && !state.data?.ended_at && !state.isLoading && !state.isError)
  const studentProgress = useLiveStudentSetProgress(sessionId)
  const studentWork = useLiveStudentWork(sessionId, Boolean(state.data && !state.data.ended_at))
  const end = useEndLiveSession(sessionId)
  const blocks = useLiveBlocks(sessionId)
  const activeKind = blocks.data?.find((block) => block.id === state.data?.active_block_id)?.resource_kind
  const trainerProgress = useLiveExerciseProgress(sessionId, 'trainer', activeKind === 'skill-trainer' && !state.data?.ended_at)
  const lessonProgress = useLiveExerciseProgress(sessionId, 'lesson', activeKind === 'learning-module' && !state.data?.ended_at)
  const catalog = useLiveResourceOptions(sessionId)
  const command = useLiveCommand(sessionId)
  const move = useMoveLiveSession(sessionId)
  const reorder = useReorderLiveSession(sessionId)
  const append = useAppendLiveSession(sessionId)

  useEffect(() => {
    let active = true
    const heartbeat = async (): Promise<{ message: string; denied: boolean } | null> => {
      try {
        await liveTeachingApi.command(sessionId, 'join')
        return null
      } catch (error) {
        return { message: error instanceof Error ? error.message : 'Could not join this session', denied: error instanceof LiveTeachingRequestError && [401, 403, 409].includes(error.status) }
      }
    }
    const refresh = () => {
      if (leaving.current) return
      const pending = pendingHeartbeat.current?.sessionId === sessionId ? pendingHeartbeat.current.promise : heartbeat()
      pendingHeartbeat.current = { sessionId, promise: pending }
      void pending.then((error) => {
        if (active) { setJoined(error === null); setPresenceError(error?.message ?? null); setPresenceDenied(error?.denied ?? false); if (!error) setPresenceVerification({ sessionId, at: Date.now() }) }
      }).finally(() => { if (pendingHeartbeat.current?.promise === pending) pendingHeartbeat.current = null })
    }
    refresh()
    const timer = window.setInterval(refresh, 10000)
    return () => { active = false; window.clearInterval(timer) }
  }, [sessionId])

  useEffect(() => {
    if (!state.data?.ended_at) return
    setDraft(null)
    setPickerOpen(false)
    setConfirmEnd(false)
    setPendingMove(null)
    setDetailStudent(null)
  }, [state.data?.ended_at])

  const session = sessions.data?.find((item) => item.session_id === sessionId)
  const items = (blocks.data ?? []).map((block) => ({
    id: block.id,
    title: catalog.options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === block.resource_kind && item.id === block.resource_id)?.label ?? `${block.resource_kind} resource`,
    description: block.resource_kind,
    visited: block.visited_at !== null,
  }))
  const activeIndex = items.findIndex((item) => item.id === state.data?.active_block_id)
  const activeBlock = blocks.data?.find((block) => block.id === state.data?.active_block_id)
  const activeResource: LiveResourceOption | null = activeBlock ? catalog.options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === activeBlock.resource_kind && item.id === activeBlock.resource_id) ?? (activeBlock.resource_kind === 'question' ? { id: activeBlock.resource_id, label: 'Question', tab: 'stems', placement: { resource_kind: 'question', resource_id: activeBlock.resource_id }, children: [] } : null) : null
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
  const leave = async () => {
    leaving.current = true
    setExiting(true)
    try {
      await pendingHeartbeat.current?.promise
      await command.mutateAsync('leave')
      router.push('/ucat/classes')
    } catch {
      leaving.current = false
      setExiting(false)
    }
  }

  return <main className="flex min-h-screen flex-col bg-background">
    <header className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-4">
      <div><p className="text-sm text-muted-foreground">UCAT session</p><h1 className="text-xl font-semibold">{session?.long_name ?? session?.short_name ?? 'UCAT session'}</h1>{!state.data && !state.isLoading && !state.isError && session?.start_at && session.end_at ? <LiveSessionSchedule start={session.start_at} end={session.end_at} /> : null}{state.data && !state.data.ended_at && state.data.started_at ? <LiveSessionElapsed startedAt={state.data.started_at} /> : null}</div>
      <div className="flex gap-2">{!state.data && !state.isLoading && !state.isError ? <Button type="button" variant="outline" disabled={!joined || exiting} onClick={() => setEditingSession(true)}>Edit session</Button> : null}{state.data && !state.data.ended_at ? <Button type="button" disabled={!joined || end.isPending} onClick={() => setConfirmEnd(true)}>End session</Button> : null}{state.data && !state.data.ended_at ? <Button type="button" variant="outline" disabled={!joined || append.isPending || draft !== null} onClick={() => setPickerOpen(true)}>Add resource</Button> : null}<Button type="button" variant="destructive" onClick={() => void leave()} disabled={command.isPending}>Exit</Button></div>
    </header>
    <InPersonCast sessionId={sessionId} activeBlockId={state.data?.active_block_id ?? null} revision={state.data?.revision ?? 0} allowed={Boolean(joined && !exiting && roomWithinWindow && !roomUncertain && state.data && !state.data.ended_at)}>
    <div className="flex flex-1 flex-col gap-4 p-6">
      {presenceError ? <p role="alert">{presenceError}</p> : null}
      {command.isError ? <p role="alert">{command.error.message}</p> : null}
      {move.isError ? <p role="alert">{move.error.message}</p> : null}
      {end.isError ? <p role="alert">{end.error.message}</p> : null}
      {progressError ? <p role="alert">{progressError}</p> : null}
      {append.isError && !pickerOpen ? <p role="alert">{append.error.message}</p> : null}
      <div className={state.data && !state.data.ended_at ? 'grid h-[calc(100dvh-12rem)] min-h-[32rem] gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]' : !state.data && !state.isLoading && !state.isError ? 'grid gap-4 lg:grid-cols-2' : ''}>
        <div className={state.data && !state.data.ended_at ? 'flex min-h-0 flex-col gap-4 overflow-y-auto' : !state.data && !state.isLoading && !state.isError ? 'contents' : 'space-y-4'}>
      {!exiting && !state.isLoading && !state.data?.ended_at && roomWithinWindow && ((joined && !state.isError && state.isFetchedAfterMount) || preserveCall) ? <InPersonSessionCall sessionId={sessionId} roomUncertain={roomUncertain} /> : null}
      {state.isLoading ? <p role="status">Loading session…</p> : !roomWithinWindow || roomDenied ? <p role="alert">Could not verify session access.</p> : state.isError ? <p role="alert">Could not load the session.</p> : !state.data ? <section className="space-y-4 rounded-lg border p-6"><h2 className="text-lg font-semibold">Waiting room</h2><p>See who has joined before starting.</p>{!joined || waitingRoster.isPending ? <p role="status">Loading participants…</p> : waitingRoster.isError ? <p role="alert">Could not load participants.</p> : waitingRoster.data?.length ? <ul aria-label="Session participants" className="space-y-2">{waitingRoster.data.map((participant) => <li key={`${participant.role}-${participant.id}`} className="flex flex-wrap items-center justify-between gap-2"><span className="break-words">{participant.name} <span className="text-muted-foreground">· {participant.role === 'tutor' ? 'Tutor' : 'Student'}</span></span><span className="text-sm">{participant.present ? 'Joined' : 'Not joined'}</span></li>)}</ul> : <p>No participants assigned.</p>}<Button type="button" onClick={() => command.mutate('start')} disabled={!joined || command.isPending}>Start session</Button></section> : state.data.ended_at ? <TutorSessionReview sessionId={sessionId} /> : <section aria-label="Current block" className="flex shrink-0 flex-col gap-4 rounded-lg border p-6"><h2 className="text-lg font-semibold">{items[activeIndex]?.title ?? 'No current block'}</h2><div className="flex gap-2"><Button type="button" variant="outline" aria-label="Previous block" disabled={!joined || move.isPending || activeIndex <= 0} onClick={() => void goTo(items[activeIndex - 1].id)}>Previous</Button><Button type="button" variant="outline" aria-label="Next block" disabled={!joined || move.isPending || activeIndex < 0 || activeIndex >= items.length - 1} onClick={() => void goTo(items[activeIndex + 1].id)}>Next</Button></div>{catalog.loading || blocks.isLoading ? <p role="status">Loading current block…</p> : activeResource ? <div className={`flex shrink-0 flex-col ${['set', 'stem', 'question', 'mock'].includes(activeBlock?.resource_kind ?? '') ? 'h-[36rem]' : 'h-[32rem]'}`}><ResourcePreview key={activeBlock?.id} item={activeResource} sessionId={sessionId} options={catalog.options} live allowInk={joined && !exiting} blockId={activeBlock?.id} /></div> : activeBlock ? <p role="alert">This block is unavailable.</p> : null}{activeBlock && ['set', 'question', 'stem', 'mock'].includes(activeBlock.resource_kind) ? <section aria-label="Student set progress" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Student progress</h3>{studentProgress.isError ? <p role="alert">Could not load student progress.</p> : (studentProgress.data ?? []).filter((student) => student.block_id === activeBlock.id).map((student) => <p key={student.student_id} className="text-sm">{student.student_first_name} {student.student_last_name}: {student.completed_at ? `Complete${student.score_points === null ? '' : ` · ${student.score_points} / ${student.total_points} points`}` : student.started_at ? `${student.question_position === null ? 'In progress' : `Question ${student.question_position} of ${student.question_count ?? 0}`} · ${student.answered_count} answered${student.correct_count === null || (activeBlock.resource_kind === 'mock' && !student.marked_count) ? '' : ` · ${student.correct_count} / ${activeBlock.resource_kind === 'mock' ? student.marked_count : student.answered_count} correct`}` : 'Not started'}{student.present ? '' : ' · Away'} <Button type="button" variant="link" onClick={() => setDetailStudent({ id: student.student_id, name: `${student.student_first_name} ${student.student_last_name}` })}>Student details</Button></p>)}</section> : null}{activeBlock?.resource_kind === 'skill-trainer' ? <section aria-label="Student trainer progress" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Student progress</h3>{trainerProgress.isPending ? <p role="status">Loading student progress…</p> : trainerProgress.isError ? <p role="alert">Could not load student progress.</p> : (trainerProgress.data ?? []).filter((student) => student.block_id === activeBlock.id).map((student) => <p key={student.student_id} className="text-sm">{student.student_first_name} {student.student_last_name}: {student.completed ? `Complete${student.score === null ? '' : ` · ${student.score} points`}` : student.started ? `${student.item_position === null ? 'In progress' : `Item ${student.item_position} of ${student.item_count ?? 0}`}${student.score === null ? '' : ` · ${student.score} points`}` : 'Not started'}{student.present ? '' : ' · Away'}</p>)}</section> : null}{activeBlock?.resource_kind === 'learning-module' ? <section aria-label="Lesson exercise progress" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Lesson exercise progress</h3>{lessonProgress.isPending ? <p role="status">Loading student progress…</p> : lessonProgress.isError ? <p role="alert">Could not load student progress.</p> : (lessonProgress.data ?? []).filter((item) => item.block_id === activeBlock.id).length ? (lessonProgress.data ?? []).filter((item) => item.block_id === activeBlock.id).map((item) => <p key={`${item.student_id}-${item.module_block_id}`} className="text-sm">{item.student_first_name} {item.student_last_name}: {item.label} · {item.completed ? 'Complete' : item.started ? item.item_position === null ? 'In progress' : `Item ${item.item_position} of ${item.item_count ?? 0}` : 'Not started'}{item.answered_count === null || !item.started ? '' : ` · ${item.answered_count} answered`}{item.score === null ? '' : ` · ${item.score}${(() => { const total = studentWork.data?.find((work) => work.block_id === item.block_id && work.module_block_id === item.module_block_id && work.student_id === item.student_id)?.total; return total == null ? '' : ` / ${total}` })()} points`}{item.present ? '' : ' · Away'}</p>) : <p>No student exercise progress.</p>}</section> : null}<section aria-label="Session students" className="max-h-40 shrink-0 overflow-auto border-t pt-3"><h3 className="font-semibold">Students</h3>{waitingRoster.isPending ? <p role="status">Loading students…</p> : waitingRoster.isError ? <p role="alert">Could not load students.</p> : (waitingRoster.data ?? []).filter((participant) => participant.role === 'student').map((participant) => <p key={participant.id} className="text-sm">{participant.name} · {participant.present ? 'Joined' : 'Away'} <Button type="button" variant="link" onClick={() => setDetailStudent({ id: participant.id, name: participant.name })}>Student details</Button></p>)}</section></section>}
        </div>
        {state.data && !state.data.ended_at && !state.isLoading && !state.isError && roomWithinWindow && !roomDenied ? draft ? <section aria-label="Edit blocks" className="flex min-h-0 flex-col rounded-lg border bg-card"><div className="space-y-1 border-b px-4 py-3"><h2 className="font-semibold">Edit blocks</h2><p className="text-sm text-muted-foreground">Reorder or remove upcoming blocks. Visited blocks stay in the session.</p></div>
          <div className="min-h-0 flex-1 overflow-auto p-3">{draft.upcoming.length ? <UcatSortableList ids={draft.upcoming} showMoveButtons renderLabel={(id) => items.find((item) => item.id === id)?.title ?? 'Unavailable block'} onChange={(upcoming) => setDraft((current) => current ? { ...current, ids: mergeVisibleOrderIntoFull(current.ids, current.upcoming, upcoming), upcoming } : null)} onRemove={(id) => setDraft((current) => current ? { ...current, ids: current.ids.filter((value) => value !== id), upcoming: current.upcoming.filter((value) => value !== id) } : null)} /> : <p className="text-sm text-muted-foreground">No upcoming blocks.</p>}</div>
          {reorder.isError ? <p role="alert" className="px-3">{reorder.error.message}</p> : null}
          <div className="flex justify-end gap-2 border-t p-3"><Button type="button" variant="outline" disabled={reorder.isPending} onClick={() => setDraft(null)}>Cancel</Button><Button type="button" disabled={reorder.isPending} onClick={() => reorder.mutate({ blockIds: draft.ids, expectedRevision: draft.revision }, { onSuccess: () => setDraft(null) })}>Save</Button></div>
        </section> : <LiveSessionBlocks blocks={items} activeBlockId={state.data.active_block_id} onGoToBlock={(blockId) => void goTo(blockId)} onEdit={() => setDraft({ ids: items.map((item) => item.id), upcoming: items.filter((item) => !item.visited).map((item) => item.id), revision: state.data?.revision ?? 0 })} disabled={!joined || move.isPending || reorder.isPending} /> : null}
      </div>
      {editingSession ? <LiveSessionEditor sessionId={sessionId} onClose={() => setEditingSession(false)} /> : null}
      <TutorStudentDetails sessionId={sessionId} student={detailStudent} onClose={() => setDetailStudent(null)}>{detailStudent ? <div className="space-y-2"><h3 className="font-semibold">Current block</h3>{(!activeBlock || !['set', 'question', 'stem', 'mock'].includes(activeBlock.resource_kind)) ? <p>{items[activeIndex]?.title ?? 'No current block'}</p> : null}{(studentProgress.data ?? []).filter((item) => item.student_id === detailStudent.id && item.block_id === state.data?.active_block_id).map((item) => <p key={item.block_id}>{items[activeIndex]?.title ?? 'Set'} · {item.completed_at ? `Complete${item.score_points === null ? '' : ` · ${item.score_points} / ${item.total_points} points`}` : item.started_at ? `${item.question_position === null ? 'In progress' : `Question ${item.question_position} of ${item.question_count ?? 0}`} · ${item.answered_count} answered${item.correct_count === null || (activeBlock?.resource_kind === 'mock' && !item.marked_count) ? '' : ` · ${item.correct_count} / ${activeBlock?.resource_kind === 'mock' ? item.marked_count : item.answered_count} correct`}` : 'Not started'}</p>)}<h3 className="font-semibold">Session work</h3>{studentWork.isPending ? <p role="status">Loading session work…</p> : studentWork.isError ? <p role="alert">Could not load session work.</p> : <ul>{(studentWork.data ?? []).filter((item) => item.student_id === detailStudent.id).map((item) => <li key={`${item.block_id}-${item.module_block_id ?? ''}`}>Block {item.position + 1}: {item.label} · {item.completed ? 'Complete' : 'Partial'}{item.score === null ? '' : ` · ${item.score}${item.total === null ? '' : ` / ${item.total}`} points`}{['set', 'question', 'stem', 'mock'].includes(item.resource_kind) && !item.module_block_id && (item.resource_kind !== 'mock' || item.block_id === state.data?.active_block_id) ? <SetReview sessionId={sessionId} blockId={item.block_id} studentId={detailStudent.id} current kind={item.resource_kind === 'mock' ? 'mock' : item.resource_kind === 'set' ? 'set' : 'questions'} /> : item.resource_kind === 'skill-trainer' && !item.module_block_id ? <TrainerReview sessionId={sessionId} blockId={item.block_id} studentId={detailStudent.id} current /> : null}</li>)}</ul>}</div> : null}</TutorStudentDetails>
      <AlertDialog open={confirmEnd} onOpenChange={setConfirmEnd}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>End session?</AlertDialogTitle><AlertDialogDescription>Everyone will leave the live work and see the session review. Unfinished work will remain partial.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Keep teaching</AlertDialogCancel><AlertDialogAction onClick={() => { if (state.data) end.mutate(state.data.revision); setConfirmEnd(false) }}>End session</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
      <AlertDialog open={pendingMove !== null} onOpenChange={(open) => { if (!open) setPendingMove(null) }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Students are still working</AlertDialogTitle><AlertDialogDescription>{pendingMove?.count} {pendingMove?.count === 1 ? 'student has' : 'students have'} not finished this block. Moving changes the current block for everyone.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Stay on block</AlertDialogCancel><AlertDialogAction onClick={() => { if (pendingMove && state.data && !state.data.ended_at && state.data.active_block_id === pendingMove.sourceBlockId && state.data.revision === pendingMove.revision) { move.mutate({ blockId: pendingMove.blockId, expectedRevision: pendingMove.revision }) } else { setProgressError('The session changed. Check student progress again before moving.') } setPendingMove(null) }}>Move anyway</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
      <Sheet open={pickerOpen} onOpenChange={(open) => { if (!append.isPending) setPickerOpen(open) }}><SheetContent className="flex h-full w-full flex-col sm:max-w-3xl"><SheetHeader><SheetTitle>Add resource</SheetTitle><SheetDescription>Add a Lesson or resource to the end of this session.</SheetDescription></SheetHeader><div className="min-h-0 flex-1 overflow-auto py-4">{append.isError ? <p role="alert">{append.error.message}</p> : append.isSuccess ? <p role="status">Added to session.</p> : null}<LiveResourcePicker catalog={catalog} onAdd={(placement) => {
        if (!state.data || adding.current) return
        adding.current = true
        append.mutate({ placement, expectedRevision: state.data.revision }, { onSettled: () => { adding.current = false } })
      }} /></div></SheetContent></Sheet>
    </div>
    </InPersonCast>
  </main>
}

'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@altitutor/ui'
import { TutorStudentDetails } from './TutorStudentDetails'
import { UcatRichContentBlock } from '@/features/ucat/question-engine-preview/UcatRichContentBlock'
import { useLiveBlocks, useLiveSessionReview } from '../hooks/useLiveTeaching'

type ReviewQuestion = {
  position: number
  outcome?: 'correct' | 'incorrect' | 'partial' | null
  content: {
    stem: { stemText: unknown }
    question: { questionText: unknown; answerExplanation: unknown }
    answerOptions: { id: string; answerText: unknown; answerKeyValue: string | null }[]
  }
  response: { kind: 'single_select'; selectedOptionId: string | null } | { kind: 'placement'; placements: Record<string, string> } | null
}

function Content({ value }: { value: unknown }) {
  return <UcatRichContentBlock json={value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null} plainText={typeof value === 'string' ? value : ''} textTone="theme" />
}

export function SetReview({ sessionId, blockId, moduleBlockId, studentId, current = false, kind = 'set' }: { sessionId: string; blockId: string; moduleBlockId?: string; studentId: string; current?: boolean; kind?: 'set' | 'questions' | 'mock' }) {
  const [open, setOpen] = useState(false)
  const action = moduleBlockId ? (current ? 'current-module-questions-review' : 'module-questions-review') : current ? (kind === 'mock' ? 'current-mock-review' : kind === 'questions' ? 'current-questions-review' : 'current-set-review') : kind === 'mock' ? 'mock-review' : kind === 'questions' ? 'questions-review' : 'set-review'
  const attempt = useQuery({
    queryKey: ['ucat', 'live-session', sessionId, action, studentId, blockId, moduleBlockId], enabled: open,
    refetchInterval: current && open ? 5000 : false,
    queryFn: async () => {
      const query = new URLSearchParams({ studentId, blockId, ...(moduleBlockId ? { moduleBlockId } : {}) })
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/${action}?${query}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load this attempt.')
      return await response.json() as { questions: ReviewQuestion[] }
    },
  })
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-3">
    <summary className="cursor-pointer font-medium">Review answers</summary>
    {attempt.isPending ? <p role="status">Loading attempt…</p> : attempt.isError ? <p role="alert">{attempt.error.message}</p> : current && kind === 'mock' && attempt.data.questions.length === 0 ? <p>No marked answers yet.</p> : <ol className="space-y-4 pt-3">{attempt.data.questions.map(({ content, response, position, outcome }) => <li key={position} className="space-y-2 rounded-lg border p-4">
      <h4 className="font-semibold">Question {position}</h4>{outcome ? <p>Marked: {outcome === 'partial' ? 'Partially correct' : outcome === 'correct' ? 'Correct' : 'Incorrect'}</p> : current && kind === 'mock' ? <p>Not yet marked</p> : null}<Content value={content.stem.stemText} /><Content value={content.question.questionText} />
      <ul className="space-y-2">{content.answerOptions.map((option) => {
        const selected = response?.kind === 'single_select' && response.selectedOptionId === option.id
        const placement = response?.kind === 'placement' ? response.placements[option.id] : undefined
        return <li key={option.id} className="rounded border p-2"><Content value={option.answerText} /><p className="text-sm text-muted-foreground">{selected ? 'Student answer · ' : placement ? `Student answer: ${placement} · ` : ''}{option.answerKeyValue ? `Expected: ${option.answerKeyValue}` : ''}</p></li>
      })}</ul>
      {!response || (response.kind === 'single_select' && !response.selectedOptionId) || (response.kind === 'placement' && Object.keys(response.placements).length === 0) ? <p>Not answered</p> : null}
      {content.question.answerExplanation ? <div><h5 className="font-medium">Explanation</h5><Content value={content.question.answerExplanation} /></div> : null}
    </li>)}</ol>}
  </details>
}

export function NestedTrainerReview({ score, itemsCompleted, completed }: { score: number | null; itemsCompleted?: number | null; completed: boolean | null }) {
  return <details className="mt-3"><summary className="cursor-pointer font-medium">Review trainer attempt</summary>
    <div className="space-y-1 pt-3"><p>Score: {score ?? 'Unavailable'}</p><p>Items completed: {itemsCompleted ?? 'Unavailable'}</p><p>{completed === null ? 'Unavailable' : completed ? 'Completed' : 'Partial'}</p></div>
  </details>
}

export function TrainerReview({ sessionId, blockId, studentId, current = false }: { sessionId: string; blockId: string; studentId: string; current?: boolean }) {
  const [open, setOpen] = useState(false)
  const attempt = useQuery({
    queryKey: ['ucat', 'live-session', sessionId, 'trainer-review', studentId, blockId], enabled: open,
    refetchInterval: current && open ? 5000 : false,
    queryFn: async () => {
      const query = new URLSearchParams({ studentId, blockId })
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/trainer-review?${query}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load this attempt.')
      return await response.json() as { score: number; itemsCompleted: number; completed: boolean }
    },
  })
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-3">
    <summary className="cursor-pointer font-medium">Review trainer attempt</summary>
    {attempt.isPending ? <p role="status">Loading attempt…</p> : attempt.isError ? <p role="alert">{attempt.error.message}</p> : <div className="space-y-1 pt-3"><p>Score: {attempt.data.score}</p><p>Items completed: {attempt.data.itemsCompleted}</p><p>{attempt.data.completed ? 'Completed' : 'Partial'}</p></div>}
  </details>
}

export function TutorSessionReview({ sessionId, blockTitles = [], onClose }: { sessionId: string; blockTitles?: { id: string; title: string }[]; onClose?: () => void }) {
  const [open, setOpen] = useState(Boolean(onClose))
  const [student, setStudent] = useState<{ id: string; name: string } | null>(null)
  const review = useLiveSessionReview(sessionId, open)
  const blocks = useLiveBlocks(sessionId)
  return <section className="space-y-4">{!onClose ? <><h2 className="text-lg font-semibold">Session review</h2><p>The session has ended.</p>
    <Button type="button" onClick={() => setOpen(true)}>Review student work</Button></> : null}
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) onClose?.() }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>Session review</DialogTitle><DialogDescription>Review recorded and unstarted student work.</DialogDescription></DialogHeader>
      {review.isPending || blocks.isPending ? <p role="status">Loading student work…</p> : review.isError || blocks.isError ? <p role="alert">Could not load session review.</p> : blocks.data.length === 0 ? <p>No blocks in this session.</p> : <div className="space-y-4">{[...blocks.data].sort((a, b) => a.position - b.position).map((block) => <section key={block.id} aria-label={`Block ${block.position + 1}`}><h3 className="font-semibold">Block {block.position + 1}: {blockTitles.find((item) => item.id === block.id)?.title ?? `${block.resource_kind} resource`} · {block.visited_at ? 'Visited' : 'Unvisited'}</h3>{review.data.some((item) => item.block_id === block.id) ? <ul className="space-y-2">{review.data.filter((item) => item.block_id === block.id).map((item) => <li key={`${item.student_id}-${item.block_id}-${item.module_block_id ?? ''}`} className="rounded-lg border p-4"><span className="font-semibold">{item.student_first_name} {item.student_last_name}</span> · Block {item.position + 1}: {item.label} · {item.completed === null ? 'No recorded work' : item.completed ? 'Complete' : 'Partial'}{item.score === null ? '' : ` · ${item.score}${item.total === null ? '' : ` / ${item.total}`} points`}{item.trainer_points == null ? '' : ` · Skill trainer points: ${item.trainer_points}`}{item.completed !== null && (item.resource_kind === 'set' || item.resource_kind === 'question' || item.resource_kind === 'stem' || item.resource_kind === 'mock') ? <SetReview sessionId={sessionId} blockId={item.block_id} moduleBlockId={item.module_block_id} studentId={item.student_id} kind={item.resource_kind === 'mock' ? 'mock' : item.resource_kind === 'set' ? 'set' : 'questions'} /> : item.completed !== null && item.resource_kind === 'skill-trainer' && item.module_block_id ? <NestedTrainerReview score={item.score} itemsCompleted={item.items_completed} completed={item.completed} /> : item.completed !== null && item.resource_kind === 'skill-trainer' ? <TrainerReview sessionId={sessionId} blockId={item.block_id} studentId={item.student_id} /> : null}<div className="mt-3"><Button type="button" variant="outline" onClick={() => setStudent({ id: item.student_id, name: `${item.student_first_name} ${item.student_last_name}` })}>Student details</Button></div></li>)}</ul> : <p>No recorded student work.</p>}</section>)}</div>}
    </DialogContent></Dialog>
    <TutorStudentDetails sessionId={sessionId} student={student} onClose={() => setStudent(null)}><ul className="space-y-2">{review.data?.filter((item) => item.student_id === student?.id).map((item) => <li key={`${item.block_id}-${item.module_block_id ?? ''}`} className="rounded-lg border p-4">Block {item.position + 1}: {item.label} · {item.completed === null ? 'No recorded work' : item.completed ? 'Complete' : 'Partial'}{item.score === null ? '' : ` · ${item.score}${item.total === null ? '' : ` / ${item.total}`} points`}{item.trainer_points == null ? '' : ` · Skill trainer points: ${item.trainer_points}`}{item.completed !== null && (item.resource_kind === 'set' || item.resource_kind === 'question' || item.resource_kind === 'stem' || item.resource_kind === 'mock') && student ? <SetReview sessionId={sessionId} blockId={item.block_id} moduleBlockId={item.module_block_id} studentId={student.id} kind={item.resource_kind === 'mock' ? 'mock' : item.resource_kind === 'set' ? 'set' : 'questions'} /> : item.completed !== null && item.resource_kind === 'skill-trainer' && item.module_block_id ? <NestedTrainerReview score={item.score} itemsCompleted={item.items_completed} completed={item.completed} /> : item.completed !== null && item.resource_kind === 'skill-trainer' && student ? <TrainerReview sessionId={sessionId} blockId={item.block_id} studentId={student.id} /> : null}</li>)}</ul></TutorStudentDetails>
  </section>
}

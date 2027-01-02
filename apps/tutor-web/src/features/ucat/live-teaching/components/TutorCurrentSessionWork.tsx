'use client'

import type { LiveBlock } from '../api/live-teaching'
import type { useLiveStudentWork } from '../hooks/useLiveTeaching'
import { NestedTrainerReview, SetReview, TrainerReview } from './TutorSessionReview'

type Work = NonNullable<ReturnType<typeof useLiveStudentWork>['data']>[number]

export function TutorCurrentSessionWork({ sessionId, studentId, blocks, titles, work }: {
  sessionId: string
  studentId: string
  blocks: LiveBlock[]
  titles: { id: string; title: string }[]
  work: Work[]
}) {
  return <ol className="space-y-2">{[...blocks].sort((a, b) => a.position - b.position).map((block) => {
    const entries = work.filter((item) => item.student_id === studentId && item.block_id === block.id)
    return <li key={block.id} className="rounded-lg border p-4"><h4 className="font-semibold">Block {block.position + 1}: {titles.find((item) => item.id === block.id)?.title ?? `${block.resource_kind} resource`}</h4>
      {entries.length === 0 ? <p>No recorded work</p> : <ul className="space-y-2">{entries.map((item) => <li key={item.module_block_id ?? item.block_id}>{item.module_block_id ? `${item.label} · ` : ''}{item.completed ? 'Complete' : 'Partial'}{item.score === null ? '' : ` · ${item.score}${item.total === null ? '' : ` / ${item.total}`} points`}{item.trainer_points == null ? '' : ` · Skill trainer points: ${item.trainer_points}`}{['set', 'question', 'stem', 'mock'].includes(item.resource_kind) ? <SetReview sessionId={sessionId} blockId={item.block_id} moduleBlockId={item.module_block_id} studentId={studentId} current kind={item.resource_kind === 'mock' ? 'mock' : item.resource_kind === 'set' ? 'set' : 'questions'} /> : item.resource_kind === 'skill-trainer' && item.module_block_id ? <NestedTrainerReview score={item.score} itemsCompleted={item.items_completed} completed={item.completed} /> : item.resource_kind === 'skill-trainer' ? <TrainerReview sessionId={sessionId} blockId={item.block_id} studentId={studentId} current /> : null}</li>)}</ul>}
    </li>
  })}</ol>
}

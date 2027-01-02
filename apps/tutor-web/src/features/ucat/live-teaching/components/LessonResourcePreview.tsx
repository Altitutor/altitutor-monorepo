'use client'

import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Button, SkillTrainerItemPreview } from '@altitutor/ui'
import { isUcatSkillTrainerKey } from '@altitutor/shared'
import { UcatLearningModuleLessonPreview } from '@/features/ucat/learning-modules/components/UcatLearningModuleLessonPreview'
import { useUcatLearningModule, useUcatLearningModuleBlocks } from '@/features/ucat/learning-modules/hooks/useUcatLearningModules'
import { UcatRichContentBlock } from '@/features/ucat/question-engine-preview/UcatRichContentBlock'
import { useUcatQuestionCatalogByStemIds, useUcatQuestionDetail } from '@/features/ucat/questions/hooks/useUcatQuestions'
import { UcatSetPreviewContent } from '@/features/ucat/sets/components/UcatSetPreviewContent'
import { useUcatSetDetail } from '@/features/ucat/sets/hooks/useUcatSets'
import { ucatSetsApi } from '@/features/ucat/sets/api/sets'
import { useUcatMockDetail } from '@/features/ucat/mocks/hooks/useUcatMocks'
import { useUcatSkillTrainerItems } from '@/features/ucat/skill-trainer/hooks/useUcatSkillTrainerItems'
import { proseMirrorToPlainText } from '@/features/ucat/shared/lib/rich-text'
import { useLiveResourceMetadata } from '../hooks/useLiveTeaching'
import type { LiveResourcePlacement } from '../api/live-teaching'
import type { LiveResourceOption } from './LiveResourcePicker'
import { TrainerAnswers } from './TrainerAnswers'

export function LessonResourcePreview({ item, rehearsal = false }: { item: LiveResourceOption; rehearsal?: boolean }) {
  if (!('resource_kind' in item.placement)) return null
  switch (item.placement.resource_kind) {
    case 'set': return <SetPreview id={item.id} rehearsal={rehearsal} />
    case 'mock': return <MockPreview id={item.id} rehearsal={rehearsal} />
    case 'learning-module': return <ModulePreview id={item.id} rehearsal={rehearsal} />
    case 'skill-trainer': return <TrainerPreview trainerKey={item.trainerKey} rehearsal={rehearsal} />
    case 'question': return <QuestionPreview stemId={item.stemId ?? null} questionId={item.id} rehearsal={rehearsal} />
    case 'stem': return <QuestionPreview stemId={item.id} rehearsal={rehearsal} />
  }
}

function SetPreview({ id, rehearsal }: { id: string; rehearsal: boolean }) {
  const query = useUcatSetDetail(id)
  if (query.isLoading) return <p role="status">Loading set…</p>
  if (query.isError || !query.data) return <p role="alert">Could not load this set.</p>
  const stems = (query.data.stems as { stem_id: string }[] | null) ?? []
  return <StemSequence stemIds={stems.map((stem) => stem.stem_id)} rehearsal={rehearsal} />
}

function QuestionPreview({ stemId, questionId, rehearsal }: { stemId: string | null; questionId?: string; rehearsal: boolean }) {
  const query = useUcatQuestionDetail(stemId)
  if (query.isLoading) return <p role="status">Loading question…</p>
  if (query.isError || !query.data) return <p role="alert">Could not load this question.</p>
  const questions = questionId ? query.data.questions.filter((question) => question.id === questionId) : query.data.questions
  const detail = { ...query.data, questions }
  return (
    <div className="min-h-0 flex-1">
      <UcatSetPreviewContent stemIds={[detail.id]} stemCatalog={[{ id: detail.id, text: proseMirrorToPlainText(detail.stem_text), questionsCount: questions.length }]} scopedDetails={[detail]} showAnswer={false} interactive={rehearsal} showAnswerPanel={rehearsal} />
    </div>
  )
}

function StemSequence({ stemIds, groups, rehearsal }: {
  stemIds: string[]
  groups?: { id: string; label: string; stemIds: string[] }[]
  rehearsal: boolean
}) {
  const query = useUcatQuestionCatalogByStemIds(stemIds)
  if (query.isLoading) return <p role="status">Loading questions…</p>
  if (query.isError) return <p role="alert">Could not load these questions.</p>
  const catalog = (query.data ?? []).flatMap((row) => row.id
    ? [{ id: row.id, text: proseMirrorToPlainText(row.stem_text), questionsCount: row.question_count }]
    : [])
  return <div className="min-h-0 flex-1"><UcatSetPreviewContent stemIds={stemIds} stemCatalog={catalog} navigatorGroups={groups} showAnswer={false} interactive={rehearsal} showAnswerPanel={rehearsal} /></div>
}

function MockPreview({ id, rehearsal }: { id: string; rehearsal: boolean }) {
  const mock = useUcatMockDetail(id)
  const sets = ((mock.data?.sets as { id?: string; set_id?: string; question_set_id?: string }[] | null) ?? []).flatMap((item) => item.set_id ?? item.question_set_id ?? item.id ?? [])
  const queries = useQueries({ queries: sets.map((setId) => ({ queryKey: ['ucat', 'lesson-preview-set', setId], queryFn: () => ucatSetsApi.detail(setId) })) })
  if (mock.isLoading || queries.some((query) => query.isLoading)) return <p role="status">Loading mock…</p>
  if (mock.isError || !mock.data || queries.some((query) => query.isError)) return <p role="alert">Could not load this mock.</p>
  const groups = sets.map((setId, index) => ({
    id: setId,
    label: queries[index].data?.display_name ?? `Set ${index + 1}`,
    stemIds: ((queries[index].data?.stems as { stem_id: string }[] | null) ?? []).map((stem) => stem.stem_id),
  }))
  return <StemSequence stemIds={groups.flatMap((group) => group.stemIds)} groups={groups} rehearsal={rehearsal} />
}

function ModulePreview({ id, rehearsal }: { id: string; rehearsal: boolean }) {
  const lesson = useUcatLearningModule(id)
  const blocks = useUcatLearningModuleBlocks(id)
  const placements = (blocks.data ?? []).flatMap((block): LiveResourcePlacement[] => {
    if (block.question_id) return [{ resource_kind: 'question', resource_id: block.question_id }]
    if (block.question_stem_id) return [{ resource_kind: 'stem', resource_id: block.question_stem_id }]
    return block.skill_trainer_id ? [{ resource_kind: 'skill-trainer', resource_id: block.skill_trainer_id }] : []
  })
  const metadata = useLiveResourceMetadata(null, placements)
  if (lesson.isLoading || blocks.isLoading || metadata.isLoading) return <p role="status">Loading learning module…</p>
  if (lesson.isError || blocks.isError || !lesson.data || !blocks.data) return <p role="alert">Could not load this learning module.</p>
  const draft = blocks.data.map((block) => ({
    ...block,
    clientId: block.id,
    question_stem_id: block.question_stem_id ?? metadata.data?.find((item) => item.kind === 'question' && item.id === block.question_id)?.stemId ?? null,
    content: block.content && typeof block.content === 'object' && !Array.isArray(block.content) ? block.content as Record<string, unknown> : {},
  }))
  const stemOptions = (metadata.data ?? []).filter((item) => item.kind === 'stem').map((item) => ({ id: item.id, text: item.label ?? 'Question stem' }))
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <UcatLearningModuleLessonPreview live={rehearsal} title={lesson.data.title} description={lesson.data.description ?? ''} blocks={draft} stemOptions={stemOptions} renderSkillTrainer={(trainerId) => (
        <TrainerPreview trainerKey={metadata.data?.find((item) => item.kind === 'skill-trainer' && item.id === trainerId)?.trainerKey} rehearsal={rehearsal} />
      )} />
    </div>
  )
}

function TrainerPreview({ trainerKey, rehearsal }: { trainerKey?: string | null; rehearsal: boolean }) {
  const query = useUcatSkillTrainerItems({ trainerKey: trainerKey ?? '', approvalStatus: 'approved' })
  const [index, setIndex] = useState(0)
  if (query.isLoading) return <p role="status">Loading skill trainer…</p>
  const key = trainerKey ?? ''
  if (query.isError || !isUcatSkillTrainerKey(key)) return <p role="alert">Could not load the skill trainer.</p>
  const items = (query.data ?? []).filter((item) => item.is_active)
  const item = items[index]
  if (!item) return <p>No approved active questions are available.</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p>Question {index + 1} of {items.length}</p>
      <div className="min-h-0 flex-1 overflow-auto">
        <SkillTrainerItemPreview trainerKey={key} content={item.content} contentKey={item.id} showAnswer={false} RichContent={({ json, plainText, className }) => <UcatRichContentBlock json={json} plainText={plainText} className={className} />} />
        {rehearsal ? <TrainerAnswers trainerKey={key} content={item.content} /> : null}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</Button>
        <Button type="button" variant="outline" disabled={index >= items.length - 1} onClick={() => setIndex(index + 1)}>Next</Button>
      </div>
    </div>
  )
}

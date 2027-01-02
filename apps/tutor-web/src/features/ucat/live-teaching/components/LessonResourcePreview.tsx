'use client'

import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Button, SkillTrainerItemPreview } from '@altitutor/ui'
import { isUcatSkillTrainerKey } from '@altitutor/shared'
import { UcatLearningModuleLessonPreview } from '@/features/ucat/learning-modules/components/UcatLearningModuleLessonPreview'
import { useUcatLearningModule, useUcatLearningModuleBlocks } from '@/features/ucat/learning-modules/hooks/useUcatLearningModules'
import { UcatRichContentBlock } from '@/features/ucat/question-engine-preview/UcatRichContentBlock'
import { useUcatQuestionDetail } from '@/features/ucat/questions/hooks/useUcatQuestions'
import { UcatSetPreviewContent } from '@/features/ucat/sets/components/UcatSetPreviewContent'
import { useUcatSetDetail } from '@/features/ucat/sets/hooks/useUcatSets'
import { ucatSetsApi } from '@/features/ucat/sets/api/sets'
import { useUcatMockDetail } from '@/features/ucat/mocks/hooks/useUcatMocks'
import { useUcatSkillTrainerItems } from '@/features/ucat/skill-trainer/hooks/useUcatSkillTrainerItems'
import type { LessonResourceOption, useLessonResourceCatalog } from '../hooks/useLessonResourceCatalog'

type Catalog = ReturnType<typeof useLessonResourceCatalog>

export function LessonResourcePreview({ option, catalog }: { option: LessonResourceOption; catalog: Catalog }) {
  if (option.resource_kind === 'set') return <SetPreview id={option.resource_id} catalog={catalog} />
  if (option.resource_kind === 'mock') return <MockPreview id={option.resource_id} catalog={catalog} />
  if (option.resource_kind === 'learning-module') return <ModulePreview id={option.resource_id} catalog={catalog} />
  if (option.resource_kind === 'skill-trainer') return <TrainerPreview trainerKey={option.trainerKey ?? ''} />
  if (option.resource_kind === 'question') return <QuestionPreview option={option} catalog={catalog} />
  return <div className="min-h-0 flex-1"><UcatSetPreviewContent stemIds={[option.resource_id]} stemCatalog={catalog.stems} showAnswer={false} /></div>
}

function SetPreview({ id, catalog }: { id: string; catalog: Catalog }) {
  const query = useUcatSetDetail(id)
  if (query.isLoading) return <p role="status">Loading set…</p>
  if (query.isError || !query.data) return <p role="alert">Could not load this set.</p>
  const stems = (query.data.stems as { stem_id: string }[] | null) ?? []
  return <div className="min-h-0 flex-1"><UcatSetPreviewContent stemIds={stems.map((stem) => stem.stem_id)} stemCatalog={catalog.stems} showAnswer={false} /></div>
}

function QuestionPreview({ option, catalog }: { option: LessonResourceOption; catalog: Catalog }) {
  const query = useUcatQuestionDetail(option.stemId ?? null)
  if (query.isLoading) return <p role="status">Loading question…</p>
  if (query.isError || !query.data) return <p role="alert">Could not load this question.</p>
  const questions = query.data.questions.filter((question) => question.id === option.resource_id)
  if (!questions.length) return <p role="alert">This question is unavailable.</p>
  const detail = { ...query.data, questions }
  const stem = catalog.stems.find((item) => item.id === detail.id)
  return <div className="min-h-0 flex-1"><UcatSetPreviewContent stemIds={[detail.id]} stemCatalog={[{ id: detail.id, text: stem?.text ?? '', questionsCount: 1 }]} scopedDetails={[detail]} showAnswer={false} /></div>
}

function MockPreview({ id, catalog }: { id: string; catalog: Catalog }) {
  const mock = useUcatMockDetail(id)
  const sets = ((mock.data?.sets as { id?: string; set_id?: string; question_set_id?: string }[] | null) ?? []).flatMap((item) => item.set_id ?? item.question_set_id ?? item.id ?? [])
  const queries = useQueries({ queries: sets.map((setId) => ({ queryKey: ['ucat', 'lesson-preview-set', setId], queryFn: () => ucatSetsApi.detail(setId) })) })
  if (mock.isLoading || queries.some((query) => query.isLoading)) return <p role="status">Loading mock…</p>
  if (mock.isError || !mock.data || queries.some((query) => query.isError)) return <p role="alert">Could not load this mock.</p>
  const groups = sets.map((setId, index) => ({ id: setId, label: catalog.sets.find((item) => item.id === setId)?.display_name ?? `Set ${index + 1}`, stemIds: ((queries[index].data?.stems as { stem_id: string }[] | null) ?? []).map((stem) => stem.stem_id) }))
  return <div className="min-h-0 flex-1"><UcatSetPreviewContent stemIds={groups.flatMap((group) => group.stemIds)} stemCatalog={catalog.stems} navigatorGroups={groups} showAnswer={false} /></div>
}

function ModulePreview({ id, catalog }: { id: string; catalog: Catalog }) {
  const lesson = useUcatLearningModule(id)
  const blocks = useUcatLearningModuleBlocks(id)
  if (lesson.isLoading || blocks.isLoading) return <p role="status">Loading learning module…</p>
  if (lesson.isError || blocks.isError || !lesson.data || !blocks.data) return <p role="alert">Could not load this learning module.</p>
  const draft = blocks.data.map((block) => ({ ...block, clientId: block.id, content: block.content && typeof block.content === 'object' && !Array.isArray(block.content) ? block.content as Record<string, unknown> : {} }))
  return <div className="min-h-0 flex-1 overflow-auto"><UcatLearningModuleLessonPreview title={lesson.data.title} description={lesson.data.description ?? ''} blocks={draft} stemOptions={catalog.stems} questionOptions={catalog.questions} renderSkillTrainer={(trainerId) => { const trainer = catalog.options.find((item) => item.resource_kind === 'skill-trainer' && item.resource_id === trainerId); return trainer ? <TrainerPreview trainerKey={trainer.trainerKey ?? ''} /> : <p role="alert">This skill trainer is unavailable.</p> }} /></div>
}

function TrainerPreview({ trainerKey }: { trainerKey: string }) {
  const query = useUcatSkillTrainerItems({ trainerKey, approvalStatus: 'approved' })
  const [index, setIndex] = useState(0)
  if (query.isLoading) return <p role="status">Loading skill trainer…</p>
  if (query.isError || !isUcatSkillTrainerKey(trainerKey)) return <p role="alert">Could not load this skill trainer.</p>
  const items = (query.data ?? []).filter((item) => item.is_active)
  const item = items[index]
  if (!item) return <p>No approved active questions are available.</p>
  return <div className="flex min-h-0 flex-1 flex-col gap-3"><p>Question {index + 1} of {items.length}</p><div className="min-h-0 flex-1 overflow-auto"><SkillTrainerItemPreview trainerKey={trainerKey} content={item.content} contentKey={item.id} showAnswer={false} RichContent={({ json, plainText, className }) => <UcatRichContentBlock json={json} plainText={plainText} className={className} />} /></div><div className="flex gap-2"><Button type="button" variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</Button><Button type="button" variant="outline" disabled={index >= items.length - 1} onClick={() => setIndex(index + 1)}>Next</Button></div></div>
}

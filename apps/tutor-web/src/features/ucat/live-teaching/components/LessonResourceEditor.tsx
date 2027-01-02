'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useToast } from '@altitutor/ui'
import { useUcatCategories, useUcatQuestionDetail, useUcatSections, useUcatTags, useUpdateUcatQuestionStem } from '@/features/ucat/questions/hooks/useUcatQuestions'
import { formValuesToStemBundlePayload } from '@/features/ucat/questions/lib/stem-editor-form'
import type { UcatQuestionStemFormValues } from '@/features/ucat/questions/types/schema'
import { mapCategoriesToOptions, mapTagsToOptions } from '@/features/ucat/shared/lib/taxonomy-paths'
import { lifecycleErrorToast } from '@/features/ucat/shared/lifecycle-errors'
import type { LiveResourceOption } from './LiveResourcePicker'

const LearningModuleDialog = dynamic(() => import('@/features/ucat/learning-modules/components/UcatLearningModuleDialog').then((module) => module.UcatLearningModuleDialog))
const SetDialog = dynamic(() => import('@/features/ucat/sets/components/UcatSetEditorDialog').then((module) => module.UcatSetEditorDialog))
const MockDialog = dynamic(() => import('@/features/ucat/mocks/components/UcatMockEditorDialog').then((module) => module.UcatMockEditorDialog))
const QuestionDialog = dynamic(() => import('@/features/ucat/questions/components/UcatQuestionStemDialog').then((module) => module.UcatQuestionStemDialog))

export function LessonResourceEditor({ item, onClose }: { item: LiveResourceOption; onClose: () => void }) {
  if (!('resource_kind' in item.placement)) return null
  switch (item.placement.resource_kind) {
    case 'learning-module': return <LearningModuleDialog open moduleId={item.id} onClose={onClose} />
    case 'set': return <SetDialog open setId={item.id} onClose={onClose} />
    case 'mock': return <MockDialog open mockId={item.id} onClose={onClose} />
    case 'stem': return <StemEditor stemId={item.id} onClose={onClose} />
    case 'question': return item.stemId ? <StemEditor stemId={item.stemId} questionId={item.id} onClose={onClose} /> : null
    case 'skill-trainer': return null
  }
}

function StemEditor({ stemId, questionId, onClose }: { stemId: string; questionId?: string; onClose: () => void }) {
  const router = useRouter()
  const { toast } = useToast()
  const detail = useUcatQuestionDetail(stemId)
  const update = useUpdateUcatQuestionStem()
  const sections = useUcatSections()
  const categories = useUcatCategories()
  const tags = useUcatTags()
  const questionIndex = questionId ? detail.data?.questions.find((question) => question.id === questionId)?.index ?? undefined : undefined
  async function save(values: UcatQuestionStemFormValues) {
    try {
      await update.mutateAsync({ stemId, payload: formValuesToStemBundlePayload(values, stemId) })
      onClose()
    } catch (error) {
      toast(lifecycleErrorToast(error, 'Failed to save', router.push))
    }
  }
  return (
    <QuestionDialog
      open
      title="Edit Question Stem"
      submitLabel="Save"
      onClose={onClose}
      onSubmit={save}
      sections={(sections.data ?? []).map(({ id, name, display_columns }) => ({ id, name, display_columns }))}
      categories={mapCategoriesToOptions(categories.data ?? [])}
      tags={mapTagsToOptions(tags.data ?? [])}
      initial={detail.data}
      initialQuestionIndex={questionIndex}
      loading={detail.isLoading || update.isPending}
    />
  )
}

'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getSupabaseClient } from '@/shared/lib/supabase/client'
import { useUcatLearningModules } from '@/features/ucat/learning-modules/hooks/useUcatLearningModules'
import { useUcatMocks } from '@/features/ucat/mocks/hooks/useUcatMocks'
import { useUcatQuestionCatalog, useUcatStemCatalog } from '@/features/ucat/questions/hooks/useUcatQuestions'
import { useUcatSets } from '@/features/ucat/sets/hooks/useUcatSets'
import type { LiveResourcePlacement } from '../api/live-teaching'

export type LessonResourceOption = LiveResourcePlacement & {
  label: string
  stemId?: string
  questionIndex?: number
  trainerKey?: string
}

export function useLessonResourceCatalog() {
  const sets = useUcatSets()
  const mocks = useUcatMocks()
  const modules = useUcatLearningModules({ kind: 'lesson', status: 'published' })
  const trainers = useQuery({ queryKey: ['ucat', 'lesson-enabled-trainers'], queryFn: async () => {
    const { data, error } = await getSupabaseClient().from('vtutor_ucat_skill_trainers').select('id,key,name').eq('is_enabled', true).order('sort_order')
    if (error) throw error
    return data ?? []
  } })
  const stems = useUcatStemCatalog(true, { publishedOnly: true })
  const questions = useUcatQuestionCatalog(true)
  const options = useMemo<LessonResourceOption[]>(() => [
    ...(sets.data ?? []).flatMap((item) => item.id && item.status === 'published' && !item.deleted_at ? [{ resource_kind: 'set' as const, resource_id: item.id, label: item.display_name ?? 'Set' }] : []),
    ...(mocks.data ?? []).flatMap((item) => item.id && item.status === 'published' && !item.deleted_at ? [{ resource_kind: 'mock' as const, resource_id: item.id, label: item.name ?? 'Mock' }] : []),
    ...(modules.data ?? []).filter((item) => !item.deleted_at).map((item) => ({ resource_kind: 'learning-module' as const, resource_id: item.id, label: item.title })),
    ...(trainers.data ?? []).flatMap((item) => item.id && item.key ? [{ resource_kind: 'skill-trainer' as const, resource_id: item.id, label: item.name ?? 'Skill trainer', trainerKey: item.key }] : []),
    ...(stems.data ?? []).map((item) => ({ resource_kind: 'stem' as const, resource_id: item.id, label: item.text || 'Question stem' })),
    ...(questions.data ?? []).map((item) => ({ resource_kind: 'question' as const, resource_id: item.id, label: item.label, stemId: item.stemId, questionIndex: item.questionIndex })),
  ], [sets.data, mocks.data, modules.data, trainers.data, stems.data, questions.data])
  const queries = [sets, mocks, modules, trainers, stems, questions]
  return { options, stems: stems.data ?? [], questions: questions.data ?? [], sets: sets.data ?? [], loading: queries.some((query) => query.isLoading), error: queries.some((query) => query.isError) }
}

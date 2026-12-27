import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { liveTeachingApi, type LiveCatalogFilters, type LiveCatalogKind, type LivePreparationPlacement, type LiveResourceKind, type LiveResourcePlacement } from '../api/live-teaching'
import { getSupabaseClient } from '@/shared/lib/supabase/client'

const liveKeys = {
  lessons: ['ucat', 'live-lessons'] as const,
  preparation: (sessionId: string) => ['ucat', 'live-session', sessionId, 'preparation'] as const,
  blocks: (sessionId: string) => ['ucat', 'live-session', sessionId, 'blocks'] as const,
  state: (sessionId: string) => ['ucat', 'live-session', sessionId, 'state'] as const,
}

export function useLiveWaitingRoster(sessionId: string, enabled: boolean) {
  return useQuery({ queryKey: ['ucat', 'live-session', sessionId, 'roster'], queryFn: () => liveTeachingApi.roster(sessionId), enabled, refetchInterval: 5000, retry: false })
}

export function useLiveCatalogPage(sessionId: string | null, kind: LiveCatalogKind, search: string, page: number, filters: LiveCatalogFilters, enabled = true) {
  return useQuery({
    queryKey: ['ucat', 'live-resource-catalog', sessionId, kind, search, page, filters],
    queryFn: () => liveTeachingApi.catalogPage(sessionId, kind, search, page, filters),
    enabled,
    retry: false,
    staleTime: 30_000,
  })
}

export function useLiveResourceMetadata(sessionId: string | null, placements: readonly LiveResourcePlacement[]) {
  const keys = [...new Set(placements.map(({ resource_kind, resource_id }) => `${resource_kind}:${resource_id}`))].sort()
  return useQuery({
    queryKey: ['ucat', 'live-resource-metadata', sessionId, keys],
    queryFn: () => liveTeachingApi.resourceMetadata(sessionId, keys.map((key) => {
      const [kind, id] = key.split(':')
      return { kind: kind as LiveResourceKind, id }
    })),
    enabled: keys.length > 0,
    staleTime: 60_000,
    retry: false,
  })
}

export function useLiveQuestionPreview(sessionId: string, kind: 'set' | 'stem' | 'question' | 'mock' | null, resourceId: string) {
  return useQuery({ queryKey: ['ucat', 'live-session', sessionId, 'question-preview', kind, resourceId], queryFn: () => liveTeachingApi.questionPreview(sessionId, kind ?? 'stem', resourceId), enabled: kind !== null })
}

export function useLiveModulePreview(sessionId: string, moduleId: string | null) {
  return useQuery({ queryKey: ['ucat', 'live-session', sessionId, 'module-preview', moduleId], queryFn: () => liveTeachingApi.modulePreview(sessionId, moduleId ?? ''), enabled: moduleId !== null })
}

export function useLiveTrainerPreview(sessionId: string, trainerId: string, blockId?: string, moduleBlockId?: string) {
  return useQuery({ queryKey: ['ucat', 'live-session', sessionId, 'trainer-preview', trainerId, blockId, moduleBlockId], queryFn: () => liveTeachingApi.trainerPreview(sessionId, trainerId, blockId, moduleBlockId) })
}

export function useLiveLessons(enabled = true) {
  return useQuery({ queryKey: liveKeys.lessons, queryFn: liveTeachingApi.lessons, enabled })
}

export function useSaveLiveLesson() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (lesson: { id: string | null; expected_revision: number | null; name: string; resources: LiveResourcePlacement[] }) =>
      liveTeachingApi.saveLesson(lesson),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: liveKeys.lessons })
      void client.invalidateQueries({ queryKey: ['ucat', 'live-session'] })
      void client.invalidateQueries({ queryKey: ['ucat', 'live-resource-catalog'] })
      void client.invalidateQueries({ queryKey: ['ucat', 'live-resource-metadata'] })
    },
  })
}

export function useLivePreparation(sessionId: string, enabled = true) {
  return useQuery({ queryKey: liveKeys.preparation(sessionId), queryFn: () => liveTeachingApi.preparation(sessionId), enabled })
}

export function useSaveLivePreparation(sessionId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ attachments, expectedAttachmentIds }: { attachments: LivePreparationPlacement[]; expectedAttachmentIds: string[] }) =>
      liveTeachingApi.savePreparation(sessionId, attachments, expectedAttachmentIds),
    onSuccess: () => { void client.invalidateQueries({ queryKey: liveKeys.preparation(sessionId) }) },
  })
}

export function useLiveBlocks(sessionId: string) {
  return useQuery({ queryKey: liveKeys.blocks(sessionId), queryFn: () => liveTeachingApi.blocks(sessionId), refetchInterval: 5000 })
}

export function useLiveSessionStates() {
  return useQuery({
    queryKey: ['ucat', 'live-session', 'states'],
    refetchOnMount: 'always',
    queryFn: async () => {
      const client = getSupabaseClient() as unknown as {
        from: (name: 'vtutor_ucat_live_session_state') => {
          select: (columns: string) => Promise<{ data: { session_id: string; started_at: string; ended_at: string | null }[] | null; error: Error | null }>
        }
      }
      const { data, error } = await client.from('vtutor_ucat_live_session_state').select('session_id,started_at,ended_at')
      if (error) throw error
      return data ?? []
    },
  })
}

export function useLiveSessionState(sessionId: string) {
  return useQuery({ queryKey: liveKeys.state(sessionId), queryFn: () => liveTeachingApi.state(sessionId), refetchInterval: 5000, retry: false })
}

type LiveStudentWork = {
  student_id: string
  student_first_name: string
  student_last_name: string
  block_id: string
  module_block_id?: string
  position: number
  resource_kind: string
  label: string
  completed: boolean | null
  score: number | null
  total: number | null
  items_completed?: number | null
  trainer_points?: number | null
}

type StudentWorkView = 'vtutor_ucat_live_session_review' | 'vtutor_ucat_live_student_work'
  | 'vtutor_ucat_live_module_student_work' | 'vtutor_ucat_live_module_recorded_work' | 'vtutor_ucat_live_module_results'

type StudentWorkResult = Promise<{ data: LiveStudentWork[] | null; error: Error | null }>

export function useLiveStudentWork(sessionId: string, enabled: boolean, endedOnly = false) {
  return useQuery({
    queryKey: ['ucat', 'live-session', sessionId, endedOnly ? 'review' : 'student-work'], enabled,
    refetchInterval: enabled && !endedOnly ? 5000 : false,
    queryFn: async () => {
      const client = getSupabaseClient() as unknown as {
        from: (name: StudentWorkView) => {
          select: (columns: string) => {
            eq: (column: string, value: string) => StudentWorkResult
            match: (filters: { session_id: string; ended: boolean }) => StudentWorkResult
          }
        }
      }
      const columns = 'student_id,student_first_name,student_last_name,block_id,position,resource_kind,label,completed,score,total'
      const [work, nested, moduleResults] = await Promise.all([
        client.from(endedOnly ? 'vtutor_ucat_live_session_review' : 'vtutor_ucat_live_student_work')
          .select(columns).eq('session_id', sessionId),
        client.from(endedOnly ? 'vtutor_ucat_live_module_student_work' : 'vtutor_ucat_live_module_recorded_work')
          .select(`${columns},module_block_id,items_completed`).eq('session_id', sessionId),
        client.from('vtutor_ucat_live_module_results')
          .select(`${columns},trainer_points`).match({ session_id: sessionId, ended: endedOnly }),
      ])
      const error = work.error ?? nested.error ?? moduleResults.error
      if (error) throw error

      const modules = moduleResults.data ?? []
      const completedModules = new Set(modules.map((item) => `${item.block_id}:${item.student_id}`))
      const topLevel = (work.data ?? []).filter((item) => item.resource_kind !== 'learning-module'
        || !completedModules.has(`${item.block_id}:${item.student_id}`))
      return [...topLevel, ...modules, ...nested.data ?? []].sort((a, b) => a.position - b.position)
    },
  })
}

export function useLiveSessionReview(sessionId: string, enabled: boolean) {
  return useLiveStudentWork(sessionId, enabled, true)
}

export function useEndLiveSession(sessionId: string) {
  const client = useQueryClient()
  return useMutation({ retry: false, mutationFn: (revision: number) => liveTeachingApi.end(sessionId, revision), onSettled: () => { void client.invalidateQueries({ queryKey: liveKeys.state(sessionId) }); void client.invalidateQueries({ queryKey: ['ucat', 'live-session', 'states'] }) } })
}

export type LiveTrainerProgress = { block_id: string; student_id: string; student_first_name: string; student_last_name: string; present: boolean; started: boolean; completed: boolean; item_position: number | null; item_count: number | null; answered_count: number | null; score: number | null }
export type LiveLessonProgress = LiveTrainerProgress & { module_block_id: string; resource_kind: 'question' | 'skill-trainer'; label: string; correct_count: number | null }

export function useLiveExerciseProgress(sessionId: string, kind: 'trainer' | 'lesson', enabled: boolean) {
  return useQuery({
    queryKey: ['ucat', 'live-session', sessionId, `${kind}-progress`], enabled, retry: false,
    refetchInterval: enabled ? 5000 : false,
    queryFn: async () => {
      const client = getSupabaseClient() as unknown as { from: (name: 'vtutor_ucat_live_trainer_progress' | 'vtutor_ucat_live_lesson_progress') => { select: (columns: string) => { eq: (column: string, value: string) => Promise<{ data: LiveLessonProgress[] | null; error: Error | null }> } } }
      const { data, error } = await client.from(kind === 'trainer' ? 'vtutor_ucat_live_trainer_progress' : 'vtutor_ucat_live_lesson_progress').select('*').eq('session_id', sessionId)
      if (error) throw error
      return data ?? []
    },
  })
}

export function useLiveStudentSetProgress(sessionId: string) {
  return useQuery({
    queryKey: ['ucat', 'live-session', sessionId, 'student-set-progress'],
    refetchInterval: 5000,
    queryFn: async () => {
      const client = getSupabaseClient() as unknown as {
        from: (name: 'vtutor_ucat_live_student_set_progress') => {
          select: (columns: string) => { eq: (column: string, value: string) => Promise<{ data: { block_id: string; student_id: string; student_first_name: string; student_last_name: string; present: boolean; started_at: string | null; completed_at: string | null; answered_count: number; question_count: number | null; question_position: number | null; score_points: number | null; correct_count: number | null; marked_count: number | null; total_points: number | null }[] | null; error: Error | null }> }
        }
      }
      const { data, error } = await client.from('vtutor_ucat_live_student_set_progress').select('block_id,student_id,student_first_name,student_last_name,present,started_at,completed_at,answered_count,question_count,question_position,score_points,correct_count,marked_count,total_points').eq('session_id', sessionId)
      if (error) throw error
      return data ?? []
    },
  })
}

export function useAppendLiveSession(sessionId: string) {
  const client = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: ({ placement, expectedRevision }: { placement: LivePreparationPlacement; expectedRevision: number }) =>
      liveTeachingApi.append(sessionId, placement, expectedRevision),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: liveKeys.state(sessionId) })
      void client.invalidateQueries({ queryKey: liveKeys.blocks(sessionId) })
    },
  })
}

export function useReorderLiveSession(sessionId: string) {
  const client = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: ({ blockIds, expectedRevision }: { blockIds: string[]; expectedRevision: number }) =>
      liveTeachingApi.reorder(sessionId, blockIds, expectedRevision),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: liveKeys.state(sessionId) })
      void client.invalidateQueries({ queryKey: liveKeys.blocks(sessionId) })
    },
  })
}

export function useMoveLiveSession(sessionId: string) {
  const client = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: ({ blockId, expectedRevision }: { blockId: string; expectedRevision: number }) =>
      liveTeachingApi.move(sessionId, blockId, expectedRevision),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: liveKeys.state(sessionId) })
      void client.invalidateQueries({ queryKey: liveKeys.blocks(sessionId) })
    },
  })
}

export function useLiveCommand(sessionId: string) {
  const client = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: (action: 'start') => liveTeachingApi.command(sessionId, action),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: liveKeys.state(sessionId) })
      void client.invalidateQueries({ queryKey: liveKeys.blocks(sessionId) })
      void client.invalidateQueries({ queryKey: ['ucat', 'live-session', 'states'] })
    },
  })
}

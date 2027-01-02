import type { Json } from '@altitutor/shared'
import type { StemDetailRow } from '@/features/ucat/questions/api/questions'
import type { DraftBlock } from '@/features/ucat/learning-modules/lib/learning-module-editor-types'

export type LiveResourceKind = 'learning-module' | 'question' | 'stem' | 'set' | 'mock' | 'skill-trainer'

export type LiveResourcePlacement = {
  resource_kind: LiveResourceKind
  resource_id: string
}

export type LiveLessonResource = LiveResourcePlacement & { id: string; position: number }
export type LiveLesson = {
  id: string
  name: string
  revision: number
  updated_at: string
  resources: LiveLessonResource[]
}
export type LiveAttachment = {
  id: string
  position: number
  lesson_id: string | null
  lesson_name: string | null
  resource_kind: LiveResourceKind | null
  resource_id: string | null
  lesson_resources: LiveLessonResource[]
}
export type LivePreparationPlacement = { lesson_id: string } | LiveResourcePlacement
export type LiveBlock = LiveResourcePlacement & { id: string; position: number; visited_at: string | null }
export type LiveSessionState = { started_at: string; ended_at: string | null; active_block_id: string | null; revision: number }
export type LiveSessionParticipant = { id: string; name: string; role: 'student' | 'tutor'; present: boolean }
export type LiveSessionCatalog = {
  lessons: { id: string; name: string; resources: (LiveResourcePlacement & { question_text: Json | null })[] }[]
  sets: { id: string; name: unknown }[]
  mocks: { id: string; name: string | null }[]
  modules: { id: string; name: string }[]
  trainers: { id: string; name: string; key: string }[]
  stems: { id: string; name: unknown }[]
  questions: { id: string; name: unknown }[]
}

export class LiveTeachingRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null)
    const error = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
      ? data.error
      : 'Could not update the live session'
    throw new LiveTeachingRequestError(error, response.status)
  }
  return await response.json() as T
}

function json(method: 'POST' | 'PUT', body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export const liveTeachingApi = {
  async roster(sessionId: string): Promise<LiveSessionParticipant[]> {
    return (await request<{ participants: LiveSessionParticipant[] }>(`/api/ucat/live-sessions/${sessionId}/roster`, { cache: 'no-store' })).participants
  },
  async catalog(sessionId: string): Promise<LiveSessionCatalog> {
    return (await request<{ catalog: LiveSessionCatalog }>(`/api/ucat/live-sessions/${sessionId}/catalog`)).catalog
  },
  async questionPreview(sessionId: string, kind: 'set' | 'stem' | 'question' | 'mock', resourceId: string): Promise<(StemDetailRow & { group_id: string | null; group_label: string | null })[]> {
    return (await request<{ stems: (StemDetailRow & { group_id: string | null; group_label: string | null })[] }>(`/api/ucat/live-sessions/${sessionId}/question-preview?kind=${kind}&resourceId=${encodeURIComponent(resourceId)}`)).stems
  },
  async modulePreview(sessionId: string, moduleId: string): Promise<{ title: string; description: string | null; blocks: (Omit<DraftBlock, 'id' | 'clientId'> & { id: string })[] }> {
    return (await request<{ module: { title: string; description: string | null; blocks: (Omit<DraftBlock, 'id' | 'clientId'> & { id: string })[] } }>(`/api/ucat/live-sessions/${sessionId}/module-preview?moduleId=${encodeURIComponent(moduleId)}`)).module
  },
  async trainerPreview(sessionId: string, trainerId: string, blockId?: string, moduleBlockId?: string): Promise<{ id: string; content: Record<string, unknown> }[]> {
    const query = blockId ? `blockId=${encodeURIComponent(blockId)}${moduleBlockId ? `&moduleBlockId=${encodeURIComponent(moduleBlockId)}` : ''}` : `trainerId=${encodeURIComponent(trainerId)}`
    return (await request<{ items: { id: string; content: Record<string, unknown> }[] }>(`/api/ucat/live-sessions/${sessionId}/trainer-preview?${query}`)).items
  },
  async lessons(): Promise<LiveLesson[]> {
    return (await request<{ lessons: LiveLesson[] }>('/api/ucat/live-lessons')).lessons
  },
  async saveLesson(lesson: {
    id: string | null
    expected_revision: number | null
    name: string
    resources: LiveResourcePlacement[]
  }): Promise<{ lesson_id: string; revision: number }> {
    const result = await request<{ lesson: { lesson_id: string; revision: number }[] }>(
      '/api/ucat/live-lessons', json('POST', lesson),
    )
    if (!result.lesson[0]) throw new Error('Could not save Lesson')
    return result.lesson[0]
  },
  async preparation(sessionId: string): Promise<LiveAttachment[]> {
    return (await request<{ attachments: LiveAttachment[] }>(`/api/ucat/live-sessions/${sessionId}/preparation`)).attachments
  },
  async savePreparation(sessionId: string, attachments: LivePreparationPlacement[]): Promise<void> {
    await request(`/api/ucat/live-sessions/${sessionId}/preparation`, json('PUT', { attachments }))
  },
  async blocks(sessionId: string): Promise<LiveBlock[]> {
    return (await request<{ blocks: LiveBlock[] }>(`/api/ucat/live-sessions/${sessionId}/blocks`)).blocks
  },
  async state(sessionId: string): Promise<LiveSessionState | null> {
    return (await request<{ state: LiveSessionState | null }>(`/api/ucat/live-sessions/${sessionId}/state`)).state
  },
  async end(sessionId: string, expectedRevision: number): Promise<void> {
    await request(`/api/ucat/live-sessions/${sessionId}/end`, json('POST', { expected_revision: expectedRevision }))
  },
  async move(sessionId: string, blockId: string, expectedRevision: number): Promise<void> {
    await request(`/api/ucat/live-sessions/${sessionId}/move`, json('POST', { block_id: blockId, expected_revision: expectedRevision }))
  },
  async append(sessionId: string, placement: LivePreparationPlacement, expectedRevision: number): Promise<void> {
    await request(`/api/ucat/live-sessions/${sessionId}/append`, json('POST', { placement, expected_revision: expectedRevision }))
  },
  async reorder(sessionId: string, blockIds: string[], expectedRevision: number): Promise<void> {
    await request(`/api/ucat/live-sessions/${sessionId}/reorder`, json('POST', { block_ids: blockIds, expected_revision: expectedRevision }))
  },
  async command(sessionId: string, action: 'start'): Promise<void> {
    await request(`/api/ucat/live-sessions/${sessionId}/${action}`, { method: 'POST' })
  },
  async presence(sessionId: string, command: import('@altitutor/ui').UcatPresenceCommand): Promise<{ revision?: number }> {
    return request(`/api/ucat/live-sessions/${sessionId}/presence`, { ...json('POST', command), keepalive: command.action === 'leave' })
  },
}

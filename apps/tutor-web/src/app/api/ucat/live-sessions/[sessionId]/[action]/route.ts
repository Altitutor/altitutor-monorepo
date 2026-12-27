import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const sessionIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const resourceIdSchema = sessionIdSchema
const modulePreviewSchema = z.object({ blocks: z.array(z.object({ block_type: z.string(), file_id: z.string().nullable(), content: z.record(z.string(), z.unknown()) }).passthrough()) }).passthrough()
const endSchema = z.object({ expected_revision: z.number().int().nonnegative() }).strict()
const moveSchema = z.object({ block_id: z.string().uuid(), expected_revision: z.number().int().nonnegative() }).strict()
const reorderSchema = z.object({ block_ids: z.array(z.string().uuid()), expected_revision: z.number().int().nonnegative() }).strict()
const placementSchema = z.union([
  z.object({ lesson_id: z.string().uuid() }).strict(),
  z.object({
    resource_kind: z.enum(['learning-module', 'question', 'stem', 'set', 'mock', 'skill-trainer']),
    resource_id: resourceIdSchema,
  }).strict(),
])
const preparationSchema = z.object({
  attachments: z.array(placementSchema),
  expected_attachment_ids: z.array(resourceIdSchema),
}).strict()
const appendSchema = z.object({ placement: placementSchema, expected_revision: z.number().int().nonnegative() }).strict()

async function requireSessionTutor() {
  const userClient = await createClient()
  const { data, error } = await userClient.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) {
    return { ok: false as const, response: NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 }) }
  }
  if (error || !data?.claims.sub) {
    return { ok: false as const, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  const { data: isTutor, error: tutorError } = await userClient.rpc('is_tutor')
  if (tutorError) return { ok: false as const, response: NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 }) }
  if (!isTutor) return { ok: false as const, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  return { ok: true as const, userClient, userId: data.claims.sub }
}

type CommandClient = {
  rpc: (
    name: string,
    args: { p_actor_user_id: string; p_session_id: string },
  ) => Promise<{ error: { code?: string } | null }>
}

type WaitingRosterClient = {
  rpc: (name: 'ucat_live_waiting_roster', args: { p_actor_user_id: string; p_session_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type CatalogClient = {
  rpc: (name: 'ucat_live_session_catalog', args: { p_actor_user_id: string; p_session_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type TrainerPreviewClient = {
  rpc: (name: 'ucat_live_session_trainer_preview', args: { p_actor_user_id: string; p_session_id: string; p_trainer_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type BlockTrainerPreviewClient = {
  rpc: (name: 'ucat_live_block_trainer_preview', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}
type ModuleTrainerPreviewClient = {
  rpc: (name: 'ucat_live_module_trainer_preview', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_module_block_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type QuestionPreviewClient = {
  rpc: (name: 'ucat_live_session_question_preview', args: { p_actor_user_id: string; p_session_id: string; p_kind: 'set' | 'stem' | 'question' | 'mock'; p_resource_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type ScopedProgressClient = {
  rpc: (name: 'ucat_live_tutor_progress', args: { p_actor_user_id: string; p_session_id: string; p_student_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type ScopedSetDetailClient = {
  rpc: (name: 'ucat_live_tutor_progress_set_detail', args: { p_actor_user_id: string; p_session_id: string; p_student_id: string; p_attempt_id: string }) =>
    Promise<{ data: { attempt: import('@/features/ucat/students/progress/lib/set-attempt-detail').RawSetAttempt; questions: import('@/features/ucat/students/progress/lib/set-attempt-detail').RawSetQuestion[] } | null; error: { code?: string } | null }>
}

type AttemptReviewClient = {
  rpc: (name: 'ucat_live_tutor_current_mock' | 'ucat_live_tutor_mock_review' | 'ucat_live_tutor_set_review' | 'ucat_live_tutor_questions_review' | 'ucat_live_tutor_current_questions' | 'ucat_live_tutor_current_set' | 'ucat_live_tutor_trainer_review', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_student_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type ModuleQuestionReviewClient = {
  rpc: (name: 'ucat_live_tutor_module_questions_review' | 'ucat_live_tutor_current_module_questions', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_module_block_id: string; p_student_id: string }) => Promise<{ data: unknown; error: { code?: string } | null }>
}

type ModulePreviewClient = {
  rpc: (name: 'ucat_live_session_module_preview', args: { p_actor_user_id: string; p_session_id: string; p_module_id: string }) =>
    Promise<{ data: unknown; error: { code?: string } | null }>
}

type PreparationClient = {
  rpc: (
    name: 'ucat_live_replace_prepared_attachments',
    args: { p_actor_user_id: string; p_session_id: string; p_expected_attachment_ids: string[]; p_attachments: z.infer<typeof preparationSchema>['attachments'] },
  ) => Promise<{ error: { code?: string; message?: string } | null }>
}

type MoveClient = {
  rpc: (name: 'ucat_live_move', args: {
    p_actor_user_id: string; p_session_id: string; p_block_id: string; p_expected_revision: number
  }) => Promise<{ error: { code?: string; message?: string } | null }>
}

type EndClient = { rpc: (name: 'ucat_live_end', args: { p_actor_user_id: string; p_session_id: string; p_expected_revision: number }) => Promise<{ error: { code?: string; message?: string } | null }> }

type AppendClient = {
  rpc: (name: 'ucat_live_append_placement', args: {
    p_actor_user_id: string; p_session_id: string; p_expected_revision: number; p_placement: z.infer<typeof placementSchema>
  }) => Promise<{ error: { code?: string; message?: string } | null }>
}

type ReorderClient = {
  rpc: (name: 'ucat_live_reorder_blocks', args: {
    p_actor_user_id: string; p_session_id: string; p_expected_revision: number; p_block_ids: string[]
  }) => Promise<{ error: { code?: string; message?: string } | null }>
}

type SessionReadClient = {
  from: (name: 'vtutor_ucat_live_session_blocks' | 'vtutor_ucat_live_session_attachments' | 'vtutor_ucat_live_session_state') => {
    select: (columns: string) => {
      eq: (column: 'session_id', value: string) => {
        order: (column: 'position' | 'revision') => Promise<{ data: unknown[] | null; error: unknown }>
      }
    }
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string; action: string }> },
) {
  const access = await requireSessionTutor()
  if (!access.ok) return access.response

  const { sessionId, action } = await params
  if (!sessionIdSchema.safeParse(sessionId).success || (action !== 'blocks' && action !== 'preparation' && action !== 'state' && action !== 'roster' && action !== 'catalog' && action !== 'trainer-preview' && action !== 'question-preview' && action !== 'module-preview' && action !== 'module-questions-review' && action !== 'current-module-questions-review' && action !== 'mock-review' && action !== 'set-review' && action !== 'questions-review' && action !== 'current-questions-review' && action !== 'current-mock-review' && action !== 'current-set-review' && action !== 'trainer-review' && action !== 'student-progress' && action !== 'student-set-detail')) {
    return NextResponse.json({ error: 'Invalid live session request' }, { status: 400 })
  }

  if (action === 'student-set-detail') {
    const query = new URL(request.url).searchParams
    const studentId = sessionIdSchema.safeParse(query.get('studentId'))
    const attemptId = sessionIdSchema.safeParse(query.get('attemptId'))
    if (!studentId.success || !attemptId.success) return NextResponse.json({ error: 'Invalid attempt' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as ScopedSetDetailClient
    const { data, error } = await service.rpc('ucat_live_tutor_progress_set_detail', { p_actor_user_id: access.userId, p_session_id: sessionId, p_student_id: studentId.data, p_attempt_id: attemptId.data })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: 'Attempt unavailable' }, { status: 409 })
    if (error || !data) return NextResponse.json({ error: 'Could not load the attempt' }, { status: 500 })
    const { buildSetAttemptDetail } = await import('@/features/ucat/students/progress/lib/set-attempt-detail')
    return NextResponse.json(buildSetAttemptDetail(data.attempt, data.questions), { headers: { 'Cache-Control': 'no-store' } })
  }
  if (action === 'student-progress') {
    const studentId = sessionIdSchema.safeParse(new URL(request.url).searchParams.get('studentId'))
    if (!studentId.success) return NextResponse.json({ error: 'Invalid student' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as ScopedProgressClient
    const { data, error } = await service.rpc('ucat_live_tutor_progress', { p_actor_user_id: access.userId, p_session_id: sessionId, p_student_id: studentId.data })
    if (error?.code === '42501') return NextResponse.json({ error: 'Student or tutor not assigned to this UCAT session' }, { status: 403 })
    if (error || !data) return NextResponse.json({ error: 'Could not load student progress' }, { status: 500 })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (action === 'module-questions-review' || action === 'current-module-questions-review') {
    const query = new URL(request.url).searchParams
    const block = sessionIdSchema.safeParse(query.get('blockId'))
    const moduleBlock = sessionIdSchema.safeParse(query.get('moduleBlockId'))
    const student = sessionIdSchema.safeParse(query.get('studentId'))
    if (!block.success || !moduleBlock.success || !student.success) return NextResponse.json({ error: 'Invalid attempt' }, { status: 400 })
    const { data, error } = await (getServiceRoleClient() as unknown as ModuleQuestionReviewClient).rpc(action === 'current-module-questions-review' ? 'ucat_live_tutor_current_module_questions' : 'ucat_live_tutor_module_questions_review', { p_actor_user_id: access.userId, p_session_id: sessionId, p_block_id: block.data, p_module_block_id: moduleBlock.data, p_student_id: student.data })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: 'Attempt unavailable' }, { status: 409 })
    if (error) return NextResponse.json({ error: 'Could not load the attempt' }, { status: 500 })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (action === 'mock-review' || action === 'set-review' || action === 'questions-review' || action === 'current-questions-review' || action === 'current-mock-review' || action === 'current-set-review' || action === 'trainer-review') {
    const query = new URL(request.url).searchParams
    const blockId = sessionIdSchema.safeParse(query.get('blockId'))
    const studentId = sessionIdSchema.safeParse(query.get('studentId'))
    if (!blockId.success || !studentId.success) return NextResponse.json({ error: 'Invalid attempt' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as AttemptReviewClient
    const rpc = action === 'current-mock-review' ? 'ucat_live_tutor_current_mock' : action === 'mock-review' ? 'ucat_live_tutor_mock_review' : action === 'set-review' ? 'ucat_live_tutor_set_review' : action === 'questions-review' ? 'ucat_live_tutor_questions_review' : action === 'current-questions-review' ? 'ucat_live_tutor_current_questions' : action === 'current-set-review' ? 'ucat_live_tutor_current_set' : 'ucat_live_tutor_trainer_review'
    const { data, error } = await service.rpc(rpc, { p_actor_user_id: access.userId, p_session_id: sessionId, p_block_id: blockId.data, p_student_id: studentId.data })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: 'Attempt unavailable' }, { status: 409 })
    if (error) return NextResponse.json({ error: 'Could not load the attempt' }, { status: 500 })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (action === 'roster') {
    const service = getServiceRoleClient() as unknown as WaitingRosterClient
    const { data, error } = await service.rpc('ucat_live_waiting_roster', { p_actor_user_id: access.userId, p_session_id: sessionId })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error || !Array.isArray(data)) return NextResponse.json({ error: 'Could not read session participants' }, { status: 500 })
    return NextResponse.json({ participants: data }, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (action === 'catalog') {
    const service = getServiceRoleClient() as unknown as CatalogClient
    const { data, error } = await service.rpc('ucat_live_session_catalog', { p_actor_user_id: access.userId, p_session_id: sessionId })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error) return NextResponse.json({ error: 'Could not read the resource catalog' }, { status: 500 })
    return NextResponse.json({ catalog: data })
  }
  if (action === 'trainer-preview') {
    const params = new URL(request.url).searchParams
    const trainerId = params.get('trainerId')
    const blockId = params.get('blockId')
    const moduleBlockId = params.get('moduleBlockId')
    if ((moduleBlockId && (!blockId || !resourceIdSchema.safeParse(moduleBlockId).success)) || (blockId ? !resourceIdSchema.safeParse(blockId).success : !trainerId || !resourceIdSchema.safeParse(trainerId).success)) return NextResponse.json({ error: 'Invalid skill trainer' }, { status: 400 })
    const result = blockId && moduleBlockId
      ? await (getServiceRoleClient() as unknown as ModuleTrainerPreviewClient).rpc('ucat_live_module_trainer_preview', { p_actor_user_id: access.userId, p_session_id: sessionId, p_block_id: blockId, p_module_block_id: moduleBlockId })
      : blockId
      ? await (getServiceRoleClient() as unknown as BlockTrainerPreviewClient).rpc('ucat_live_block_trainer_preview', { p_actor_user_id: access.userId, p_session_id: sessionId, p_block_id: blockId })
      : await (getServiceRoleClient() as unknown as TrainerPreviewClient).rpc('ucat_live_session_trainer_preview', { p_actor_user_id: access.userId, p_session_id: sessionId, p_trainer_id: trainerId ?? '' })
    const { data, error } = result
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error) return NextResponse.json({ error: 'Could not load the skill trainer' }, { status: 500 })
    return NextResponse.json({ items: data })
  }
  if (action === 'question-preview') {
    const url = new URL(request.url)
    const resourceId = url.searchParams.get('resourceId')
    const kind = url.searchParams.get('kind')
    if (!resourceId || !resourceIdSchema.safeParse(resourceId).success || (kind !== 'set' && kind !== 'stem' && kind !== 'question' && kind !== 'mock')) return NextResponse.json({ error: 'Invalid preview resource' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as QuestionPreviewClient
    const { data, error } = await service.rpc('ucat_live_session_question_preview', { p_actor_user_id: access.userId, p_session_id: sessionId, p_kind: kind, p_resource_id: resourceId })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Invalid preview resource' }, { status: 400 })
    if (error) return NextResponse.json({ error: 'Could not load the resource preview' }, { status: 500 })
    return NextResponse.json({ stems: data })
  }
  if (action === 'module-preview') {
    const moduleId = new URL(request.url).searchParams.get('moduleId')
    if (!moduleId || !resourceIdSchema.safeParse(moduleId).success) return NextResponse.json({ error: 'Invalid learning module' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as ModulePreviewClient
    const { data, error } = await service.rpc('ucat_live_session_module_preview', { p_actor_user_id: access.userId, p_session_id: sessionId, p_module_id: moduleId })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Invalid preview resource' }, { status: 400 })
    if (error) return NextResponse.json({ error: 'Could not load the learning module' }, { status: 500 })
    const parsed = modulePreviewSchema.safeParse(data)
    if (!parsed.success) return NextResponse.json({ error: 'Could not load the learning module' }, { status: 500 })
    const storage = getServiceRoleClient()
    const blocks = await Promise.all(parsed.data.blocks.map(async (block) => {
      if (block.block_type !== 'file' || !block.file_id) return block
      const { data: file, error: fileError } = await storage.from('files').select('bucket,storage_path,filename,mimetype').eq('id', block.file_id).maybeSingle()
      if (fileError || !file || file.bucket !== 'session-files' || !file.storage_path) return { ...block, content: { ...block.content, url: '' } }
      const { data: signed, error: signedError } = await storage.storage.from(file.bucket).createSignedUrl(file.storage_path, 3600)
      return { ...block, content: { ...block.content, label: file.filename, mimeType: file.mimetype, url: signedError ? '' : signed.signedUrl } }
    }))
    return NextResponse.json({ module: { ...parsed.data, blocks } })
  }
  const client = access.userClient as unknown as SessionReadClient
  const view = action === 'preparation' ? 'vtutor_ucat_live_session_attachments'
    : action === 'state' ? 'vtutor_ucat_live_session_state' : 'vtutor_ucat_live_session_blocks'
  const columns = action === 'preparation' ? 'id,position,lesson_id,lesson_name,resource_kind,resource_id,lesson_resources'
    : action === 'state' ? 'started_at,ended_at,active_block_id,revision' : 'id,position,resource_kind,resource_id,visited_at'
  const { data, error } = await client.from(view).select(columns)
    .eq('session_id', sessionId).order(action === 'state' ? 'revision' : 'position')
  if (error) return NextResponse.json({ error: 'Could not read the live session' }, { status: 500 })
  return NextResponse.json(action === 'preparation' ? { attachments: data } : action === 'state' ? { state: data?.[0] ?? null } : { blocks: data })
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ sessionId: string; action: string }> },
) {
  const access = await requireSessionTutor()
  if (!access.ok) return access.response
  const { sessionId, action } = await params
  if (!sessionIdSchema.safeParse(sessionId).success || action !== 'preparation') {
    return NextResponse.json({ error: 'Invalid live session request' }, { status: 400 })
  }
  const body = await request.json().catch(() => null)
  const parsed = preparationSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid session preparation' }, { status: 400 })

  const service = getServiceRoleClient() as unknown as PreparationClient
  const { error } = await service.rpc('ucat_live_replace_prepared_attachments', {
    p_actor_user_id: access.userId,
    p_session_id: sessionId,
    p_expected_attachment_ids: parsed.data.expected_attachment_ids,
    p_attachments: parsed.data.attachments,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
  if (error?.code === 'PT409') {
    const message = error.message === 'Session already started' ? error.message : 'Session content has changed. Reload the content before saving again.'
    return NextResponse.json({ error: message }, { status: 409 })
  }
  if (error?.code === '22023' || error?.code === '22P02') return NextResponse.json({ error: 'Invalid session preparation' }, { status: 400 })
  if (error) return NextResponse.json({ error: 'Could not save session preparation' }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string; action: string }> },
) {
  const access = await requireSessionTutor()
  if (!access.ok) return access.response

  const { sessionId, action } = await params
  if (!sessionIdSchema.safeParse(sessionId).success || (action !== 'presence' && action !== 'start' && action !== 'move' && action !== 'reorder' && action !== 'append' && action !== 'end')) {
    return NextResponse.json({ error: 'Invalid live session command' }, { status: 400 })
  }
  if (action === 'presence') {
    const parsed = z.discriminatedUnion('action', [
      z.object({ action: z.literal('version') }).strict(),
      z.object({ action: z.literal('reserve'), revision: z.number().int().min(0).max(2147483646), requestId: z.string().uuid().optional() }).strict(),
      z.object({ action: z.enum(['enter', 'refresh', 'leave']), revision: z.number().int().min(0).max(2147483647) }).strict(),
    ]).safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid presence command' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as { rpc: (name: 'ucat_live_presence_command' | 'ucat_live_reserve_presence', args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string } | null }> }
    const actor = { p_actor_user_id: access.userId, p_session_id: sessionId, p_actor_role: 'tutor' }
    const { data, error } = parsed.data.action === 'reserve' && parsed.data.requestId
      ? await service.rpc('ucat_live_reserve_presence', {
        ...actor, p_revision: parsed.data.revision, p_request_id: parsed.data.requestId,
      })
      : await service.rpc('ucat_live_presence_command', {
        ...actor, p_action: parsed.data.action, p_revision: 'revision' in parsed.data ? parsed.data.revision : null,
      })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: 'Presence has changed' }, { status: 409 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Invalid presence command' }, { status: 400 })
    if (error) return NextResponse.json({ error: 'Could not update presence' }, { status: 500 })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  }
  if (action === 'end') {
    const parsed = endSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid session revision' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as EndClient
    const { error } = await service.rpc('ucat_live_end', { p_actor_user_id: access.userId, p_session_id: sessionId, p_expected_revision: parsed.data.expected_revision })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: error.message === 'Session has ended' ? 'Session has ended' : 'Session has changed' }, { status: 409 })
    if (error) return NextResponse.json({ error: 'Could not end the live session' }, { status: 500 })
    return NextResponse.json({ ok: true })
  }
  if (action === 'append') {
    const parsed = appendSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid session placement' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as AppendClient
    const { error } = await service.rpc('ucat_live_append_placement', {
      p_actor_user_id: access.userId, p_session_id: sessionId,
      p_placement: parsed.data.placement, p_expected_revision: parsed.data.expected_revision,
    })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: error.message === 'Session has ended' ? 'Session has ended' : 'Session has changed' }, { status: 409 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Invalid session placement' }, { status: 400 })
    if (error) return NextResponse.json({ error: 'Could not add the live resource' }, { status: 500 })
    return NextResponse.json({ ok: true })
  }
  if (action === 'reorder') {
    const parsed = reorderSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid session blocks' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as ReorderClient
    const { error } = await service.rpc('ucat_live_reorder_blocks', {
      p_actor_user_id: access.userId, p_session_id: sessionId,
      p_block_ids: parsed.data.block_ids, p_expected_revision: parsed.data.expected_revision,
    })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: error.message === 'Session has ended' ? 'Session has ended' : 'Session has changed' }, { status: 409 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Invalid session blocks' }, { status: 400 })
    if (error) return NextResponse.json({ error: 'Could not edit the live session' }, { status: 500 })
    return NextResponse.json({ ok: true })
  }
  if (action === 'move') {
    const parsed = moveSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid session block' }, { status: 400 })
    const service = getServiceRoleClient() as unknown as MoveClient
    const { error } = await service.rpc('ucat_live_move', {
      p_actor_user_id: access.userId, p_session_id: sessionId,
      p_block_id: parsed.data.block_id, p_expected_revision: parsed.data.expected_revision,
    })
    if (error?.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error?.code === 'PT409') return NextResponse.json({ error: error.message === 'Session has ended' ? 'Session has ended' : 'Session has changed' }, { status: 409 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Invalid session block' }, { status: 400 })
    if (error) return NextResponse.json({ error: 'Could not move the live session' }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  const service = getServiceRoleClient() as unknown as CommandClient
  const { error } = await service.rpc('ucat_live_start', {
    p_actor_user_id: access.userId,
    p_session_id: sessionId,
  })
  if (error) {
    if (error.code === '42501') return NextResponse.json({ error: 'Not assigned to this UCAT session' }, { status: 403 })
    if (error.code === 'PT409') return NextResponse.json({ error: 'Session already started' }, { status: 409 })
    return NextResponse.json({ error: 'Could not update the live session' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

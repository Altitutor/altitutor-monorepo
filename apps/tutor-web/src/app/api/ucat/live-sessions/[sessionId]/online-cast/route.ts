import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const bodySchema = z.object({ blockId: id, questionId: id, moduleBlockId: id.optional() }).strict()
const headers = { 'Cache-Control': 'private, no-store' }
type Presenter = { rpc: (name: 'ucat_online_cast_present_question', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_question_id: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }
type ModulePresenter = { rpc: (name: 'ucat_online_cast_present_module_question', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_question_id: string; p_module_block_id: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }
type Clearer = { rpc: (name: 'ucat_online_cast_clear', args: { p_actor_user_id: string; p_session_id: string; p_generation: number }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }
type Availability = { rpc: (name: 'ucat_online_cast_presenter_available', args: { p_actor_user_id: string; p_session_id: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }

export async function GET(_request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  if (!id.safeParse(sessionId).success) return NextResponse.json({ error: 'Invalid session' }, { status: 400, headers })
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers })
  try {
    const result = await (getServiceRoleClient() as unknown as Availability).rpc('ucat_online_cast_presenter_available', { p_actor_user_id: data.claims.sub, p_session_id: sessionId })
    if (result.error || typeof result.data !== 'boolean') return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error?.code === '42501' ? 403 : result.error?.code === 'PT409' ? 409 : 500, headers })
    return NextResponse.json({ available: result.data }, { headers })
  } catch { return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers }) }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const body = z.object({ generation: z.number().int().positive().safe() }).strict().safeParse(await request.json().catch(() => null))
  if (!id.safeParse(sessionId).success || !body.success) return NextResponse.json({ error: 'Invalid cast request' }, { status: 400, headers })
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers })
  try {
    const result = await (getServiceRoleClient() as unknown as Clearer).rpc('ucat_online_cast_clear', {
      p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_generation: body.data.generation,
    })
    if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' ? 403 : result.error.code === 'PT409' ? 409 : 500, headers })
    if (typeof result.data !== 'boolean') return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
    return NextResponse.json({ cleared: result.data }, { headers })
  } catch { return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers }) }
}

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  if (!id.safeParse(sessionId).success) return NextResponse.json({ error: 'Invalid session' }, { status: 400, headers })
  const body = bodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Invalid cast request' }, { status: 400, headers })
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers })
  try {
    const service = getServiceRoleClient()
    const args = { p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_block_id: body.data.blockId, p_question_id: body.data.questionId }
    const result = body.data.moduleBlockId
      ? await (service as unknown as ModulePresenter).rpc('ucat_online_cast_present_module_question', { ...args, p_module_block_id: body.data.moduleBlockId })
      : await (service as unknown as Presenter).rpc('ucat_online_cast_present_question', args)
    if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' ? 403 : result.error.code === 'PT409' || result.error.code === '22023' ? 409 : 500, headers })
    const generation = z.number().int().positive().safe().safeParse(result.data)
    if (!generation.success) return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
    return NextResponse.json({ generation: generation.data }, { headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const bodySchema = z.object({ blockId: id, questionId: id }).strict()
const headers = { 'Cache-Control': 'private, no-store' }
type Presenter = { rpc: (name: 'ucat_online_cast_present_question', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_question_id: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }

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
    const service = getServiceRoleClient() as unknown as Presenter
    const result = await service.rpc('ucat_online_cast_present_question', {
      p_actor_user_id: data.claims.sub, p_session_id: sessionId,
      p_block_id: body.data.blockId, p_question_id: body.data.questionId,
    })
    if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' ? 403 : result.error.code === 'PT409' || result.error.code === '22023' ? 409 : 500, headers })
    const generation = z.number().int().positive().safe().safeParse(result.data)
    if (!generation.success) return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
    return NextResponse.json({ generation: generation.data }, { headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

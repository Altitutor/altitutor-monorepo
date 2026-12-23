import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const bodySchema = z.object({ blockId: id, questionId: id }).strict()

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  if (!id.safeParse(sessionId).success) return NextResponse.json({ error: 'Invalid session' }, { status: 400 })
  const body = bodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Invalid cast request' }, { status: 400 })
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  try {
    const service = getServiceRoleClient()
    const { data: generation, error: castError } = await service.rpc('ucat_live_cast_begin', {
      p_actor_user_id: data.claims.sub,
      p_session_id: sessionId,
      p_block_id: body.data.blockId,
      p_question_id: body.data.questionId,
    })
    if (castError) return NextResponse.json({ error: 'Cast unavailable' }, { status: castError.code === '42501' ? 403 : castError.code === 'PT409' ? 409 : 500 })
    if (!Number.isSafeInteger(generation) || Number(generation) < 1) throw new Error('Invalid cast generation')
    return NextResponse.json({ generation }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500 })
  }
}

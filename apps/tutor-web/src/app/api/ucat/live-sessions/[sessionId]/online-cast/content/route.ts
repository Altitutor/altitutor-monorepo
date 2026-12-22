import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
const bodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lesson'), blockId: id, itemId: id }).strict(),
  z.object({ kind: z.literal('trainer'), blockId: id, itemId: id, moduleBlockId: id.nullable() }).strict(),
  z.object({ kind: z.literal('file'), blockId: id, itemId: id }).strict(),
  z.object({ kind: z.literal('video'), blockId: id, itemId: id }).strict(),
])
const headers = { 'Cache-Control': 'private, no-store' }
type Presenter = {
  rpc: (name: 'ucat_online_cast_present_content', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_kind: 'lesson' | 'trainer'; p_item_id: string; p_module_block_id: string | null }) => PromiseLike<{ data: unknown; error: { code?: string } | null }>
}
type MediaPresenter = {
  rpc: (name: 'ucat_online_cast_present_media', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_module_block_id: string; p_kind: 'file' | 'video' }) => PromiseLike<{ data: unknown; error: { code?: string } | null }>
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
    const result = body.data.kind === 'file' || body.data.kind === 'video'
      ? await (service as unknown as MediaPresenter).rpc('ucat_online_cast_present_media', {
        p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_block_id: body.data.blockId,
        p_kind: body.data.kind, p_module_block_id: body.data.itemId,
      })
      : await (service as unknown as Presenter).rpc('ucat_online_cast_present_content', {
        p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_block_id: body.data.blockId,
        p_kind: body.data.kind, p_item_id: body.data.itemId,
        p_module_block_id: body.data.kind === 'trainer' ? body.data.moduleBlockId : null,
      })
    if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' ? 403 : result.error.code === 'PT409' || result.error.code === '22023' ? 409 : 500, headers })
    const generation = z.number().int().positive().safe().safeParse(result.data)
    if (!generation.success) return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
    return NextResponse.json({ generation: generation.data }, { headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

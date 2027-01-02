import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const bodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('question'), blockId: id, itemId: id, moduleBlockId: id.nullable() }).strict(),
  z.object({ kind: z.literal('trainer'), blockId: id, itemId: id, moduleBlockId: id.nullable() }).strict(),
  z.object({ kind: z.literal('content'), blockId: id, moduleBlockId: id }).strict(),
  z.object({ kind: z.literal('file'), blockId: id, moduleBlockId: id }).strict(),
  z.object({ kind: z.literal('video'), blockId: id, moduleBlockId: id }).strict(),
])
type PresentRpcClient = { rpc: (name: string, args: Record<string, string | null>) => Promise<{ data: unknown; error: { code?: string } | null }> }
const headers = { 'Cache-Control': 'private, no-store' }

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
    const service = getServiceRoleClient() as unknown as PresentRpcClient
    const actor = { p_actor_user_id: data.claims.sub, p_session_id: sessionId }
    const mode = await service.rpc('ucat_live_call_mode', { ...actor, p_role: 'tutor' })
    if (mode.error || mode.data !== false) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    const selection = body.data
    const common = { ...actor, p_block_id: selection.blockId }
    let name: string
    let args: Record<string, string | null>
    if (selection.kind === 'question') {
      name = selection.moduleBlockId ? 'ucat_live_cast_module_begin' : 'ucat_live_cast_begin'
      args = { ...common, p_question_id: selection.itemId, ...(selection.moduleBlockId ? { p_module_block_id: selection.moduleBlockId } : {}) }
    } else if (selection.kind === 'trainer') {
      name = 'ucat_live_cast_trainer_begin'
      args = { ...common, p_item_id: selection.itemId, p_module_block_id: selection.moduleBlockId }
    } else {
      name = selection.kind === 'content' ? 'ucat_live_cast_lesson_text_begin' : selection.kind === 'file' ? 'ucat_live_cast_lesson_file_begin' : 'ucat_live_cast_lesson_video_begin'
      args = { ...common, p_module_block_id: selection.moduleBlockId }
    }
    const result = await service.rpc(name, args)
    if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' ? 403 : result.error.code === 'PT409' || result.error.code === '22023' ? 409 : 500, headers })
    if (!Number.isSafeInteger(result.data) || Number(result.data) < 1) throw new Error('Invalid cast generation')
    return NextResponse.json({ generation: result.data }, { headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

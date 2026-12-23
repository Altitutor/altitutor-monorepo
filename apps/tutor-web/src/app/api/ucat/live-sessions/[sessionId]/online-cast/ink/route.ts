import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { isOnlineInkRegion } from '@/features/ucat/live-teaching/lib/online-ink-region'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const point = z.object({ x: z.number().finite().min(0).max(1), y: z.number().finite().min(0).max(1) }).strict()
const stroke = z.object({ region: z.string().refine(isOnlineInkRegion), tool: z.enum(['pen', 'highlighter', 'laser-dot', 'laser-trail']), colour: z.enum(['#2563eb', '#e11d48', '#16a34a', '#ef4444']), points: z.array(point).min(1).max(200) }).strict()
const ink = z.object({ blockId: id, questionId: id, generation: z.number().int().positive().safe(), strokes: z.array(stroke).max(200) }).strict()
const headers = { 'Cache-Control': 'private, no-store' }
type Writer = { rpc: (name: 'ucat_online_cast_write_ink', args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_question_id: string; p_generation: number; p_strokes: z.infer<typeof stroke>[] }) => PromiseLike<{ error: { code?: string } | null }> }

export async function PUT(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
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
  const reader = request.body?.getReader()
  if (!reader) return NextResponse.json({ error: 'Invalid ink' }, { status: 400, headers })
  let text = ''
  let bytes = 0
  const decoder = new TextDecoder()
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > 262144) { await reader.cancel(); return NextResponse.json({ error: 'Invalid ink' }, { status: 400, headers }) }
      text += decoder.decode(part.value, { stream: true })
    }
    text += decoder.decode()
  } catch { return NextResponse.json({ error: 'Invalid ink' }, { status: 400, headers }) }
  let value: unknown
  try { value = JSON.parse(text) } catch { return NextResponse.json({ error: 'Invalid ink' }, { status: 400, headers }) }
  const body = ink.safeParse(value)
  if (!body.success) return NextResponse.json({ error: 'Invalid ink' }, { status: 400, headers })
  try {
    const result = await (getServiceRoleClient() as unknown as Writer).rpc('ucat_online_cast_write_ink', {
      p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_block_id: body.data.blockId,
      p_question_id: body.data.questionId, p_generation: body.data.generation, p_strokes: body.data.strokes,
    })
    if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' ? 403 : result.error.code === 'PT409' || result.error.code === '22023' ? 409 : 500, headers })
    return NextResponse.json({ ok: true }, { headers })
  } catch { return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers }) }
}

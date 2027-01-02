import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { issueUcatCallTicket } from '@altitutor/shared/ucat/live-sessions/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const sessionIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

const callStatusSchema = z.object({
  online: z.boolean(),
  participants: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
})

async function handle({ params }: { params: Promise<{ sessionId: string }> }, modeOnly: boolean) {
  const { sessionId } = await params
  if (!sessionIdSchema.safeParse(sessionId).success) return NextResponse.json({ error: 'Invalid session' }, { status: 400 })
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (modeOnly) {
    try {
      const service = getServiceRoleClient() as unknown as { rpc: (name: string, args: Record<string, string>) => Promise<{ data: unknown; error: unknown }> }
      const { data: callStatus, error: modeError } = await service.rpc('ucat_live_call_status', { p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_role: 'tutor' })
      if (modeError && typeof modeError === 'object' && 'code' in modeError) {
        if (modeError.code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
        if (modeError.code === 'PT409') return NextResponse.json({ error: 'Session call ended' }, { status: 409 })
      }
      const parsed = callStatusSchema.safeParse(callStatus)
      if (modeError || !parsed.success) throw new Error('Call mode unavailable')
      return NextResponse.json(parsed.data, { headers: { 'Cache-Control': 'no-store' } })
    } catch { return NextResponse.json({ error: 'Session call unavailable' }, { status: 503 }) }
  }
  const key = process.env.UCAT_DAILY_API_KEY
  if (!key) return NextResponse.json({ error: 'Session call unavailable' }, { status: 503 })
  try {
    const ticket = await issueUcatCallTicket(getServiceRoleClient(), key, sessionId, { userId: data.claims.sub, role: 'tutor' })
    return NextResponse.json(ticket, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'Session call unavailable' }, { status: 503 })
  }
}

export async function GET(_request: Request, context: { params: Promise<{ sessionId: string }> }) { return handle(context, true) }
export async function POST(_request: Request, context: { params: Promise<{ sessionId: string }> }) { return handle(context, false) }

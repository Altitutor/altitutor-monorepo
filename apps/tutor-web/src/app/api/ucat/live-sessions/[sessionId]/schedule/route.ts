import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const idSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const instant = z.string().datetime({ offset: true })
const schema = z.object({ name: z.string().trim().min(1).max(150), startAt: instant, durationMinutes: z.number().int().min(15).max(180), expectedName: z.string().nullable(), expectedStartAt: instant.nullable(), expectedEndAt: instant.nullable() }).strict()
type ScheduleClient = { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string } | null }> }

async function access(sessionId: string) {
  if (!idSchema.safeParse(sessionId).success) return { response: NextResponse.json({ error: 'Invalid session' }, { status: 400 }) }
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return { response: NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 }) }
  if (error || !data?.claims.sub) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const tutor = await client.rpc('is_tutor')
  if (tutor.error) return { response: NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 }) }
  if (!tutor.data) return { response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  return { actor: data.claims.sub }
}
function failure(code?: string) {
  if (code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (code === 'PT409') return NextResponse.json({ error: 'Session schedule changed or is no longer editable' }, { status: 409 })
  if (code === '22023') return NextResponse.json({ error: 'Invalid online session details' }, { status: 400 })
  return NextResponse.json({ error: 'Could not update the session schedule' }, { status: 500 })
}
export async function GET(_request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const checked = await access(sessionId)
  if (checked.response) return checked.response
  const result = await (getServiceRoleClient() as unknown as ScheduleClient).rpc('ucat_live_session_schedule', { p_actor_user_id: checked.actor, p_session_id: sessionId })
  if (result.error) return failure(result.error.code)
  return NextResponse.json({ schedule: result.data })
}
export async function PUT(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const checked = await access(sessionId)
  if (checked.response) return checked.response
  const input = schema.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid online session details' }, { status: 400 })
  const value = input.data
  const result = await (getServiceRoleClient() as unknown as ScheduleClient).rpc('ucat_live_update_session_schedule', { p_actor_user_id: checked.actor, p_session_id: sessionId, p_name: value.name, p_start_at: value.startAt, p_duration_minutes: value.durationMinutes, p_expected_name: value.expectedName, p_expected_start_at: value.expectedStartAt, p_expected_end_at: value.expectedEndAt })
  if (result.error) return failure(result.error.code)
  return NextResponse.json({ ok: true })
}

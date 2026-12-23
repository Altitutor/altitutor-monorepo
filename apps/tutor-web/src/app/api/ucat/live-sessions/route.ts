import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const createSchema = z.object({
  name: z.string().trim().min(1).max(150),
  startAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(180),
}).strict()

type CreateClient = { rpc: (name: 'ucat_live_create_online_session', args: { p_actor_user_id: string; p_name: string; p_start_at: string; p_duration_minutes: number }) => Promise<{ data: unknown; error: { code?: string } | null }> }

export async function POST(request: Request) {
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const body: unknown = await request.json().catch(() => null)
  const input = createSchema.safeParse(body)
  if (!input.success) return NextResponse.json({ error: 'Invalid online session details' }, { status: 400 })
  const service = getServiceRoleClient() as unknown as CreateClient
  const result = await service.rpc('ucat_live_create_online_session', { p_actor_user_id: data.claims.sub, p_name: input.data.name, p_start_at: input.data.startAt, p_duration_minutes: input.data.durationMinutes })
  if (result.error?.code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (result.error?.code === '22023') return NextResponse.json({ error: 'Invalid online session details' }, { status: 400 })
  if (result.error || typeof result.data !== 'string') return NextResponse.json({ error: 'Could not create the online session' }, { status: 500 })
  return NextResponse.json({ sessionId: result.data }, { status: 201 })
}

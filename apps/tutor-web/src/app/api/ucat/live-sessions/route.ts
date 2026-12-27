import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const createSchema = z.object({
  name: z.string().trim().min(1).max(150),
  startAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(180),
}).strict()

type CreateClient = { rpc: (name: 'ucat_live_create_online_session', args: { p_actor_user_id: string; p_name: string; p_start_at: string; p_duration_minutes: number }) => Promise<{ data: unknown; error: { code?: string } | null }> }

export async function POST(request: Request) {
  const access = await requireUcatTutor()
  if (!access.ok) return access.response
  const body: unknown = await request.json().catch(() => null)
  const input = createSchema.safeParse(body)
  if (!input.success) return NextResponse.json({ error: 'Invalid online session details' }, { status: 400 })
  const service = getServiceRoleClient() as unknown as CreateClient
  const result = await service.rpc('ucat_live_create_online_session', { p_actor_user_id: access.actorUserId, p_name: input.data.name, p_start_at: input.data.startAt, p_duration_minutes: input.data.durationMinutes })
  if (result.error?.code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (result.error?.code === '22023') return NextResponse.json({ error: 'Invalid online session details' }, { status: 400 })
  if (result.error || typeof result.data !== 'string') return NextResponse.json({ error: 'Could not create the online session' }, { status: 500 })
  return NextResponse.json({ sessionId: result.data }, { status: 201 })
}

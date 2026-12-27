import { NextResponse } from 'next/server'
import { z } from 'zod'
import { placementSchema } from '@/features/ucat/live-teaching/server/preparation-schema'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const createSchema = z.object({
  name: z.string().trim().min(1).max(150),
  startAt: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(180),
  studentIds: z.array(z.guid()).max(500).default([]),
  attachments: z.array(placementSchema).default([]),
}).strict()

type SetupDatabase = {
  rpc: (
    name: 'ucat_live_create_prepared_online_session' | 'ucat_live_online_session_candidates',
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>
}

export async function GET(request: Request) {
  const access = await requireUcatTutor()
  if (!access.ok) return access.response

  const search = new URL(request.url).searchParams.get('search')?.trim().slice(0, 100) ?? ''
  const database = getServiceRoleClient() as unknown as SetupDatabase
  const { data, error } = await database.rpc('ucat_live_online_session_candidates', {
    p_actor_user_id: access.actorUserId,
    p_search: search,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (error) return NextResponse.json({ error: 'Could not find students' }, { status: 500 })
  return NextResponse.json({ editable: true, candidates: data })
}

export async function POST(request: Request) {
  const access = await requireUcatTutor()
  if (!access.ok) return access.response

  const input = createSchema.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid online session details, roster or content' }, { status: 400 })

  const database = getServiceRoleClient() as unknown as SetupDatabase
  const { data, error } = await database.rpc('ucat_live_create_prepared_online_session', {
    p_actor_user_id: access.actorUserId,
    p_name: input.data.name,
    p_start_at: input.data.startAt,
    p_duration_minutes: input.data.durationMinutes,
    p_student_ids: input.data.studentIds,
    p_attachments: input.data.attachments,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (error?.code === '22023') {
    const messages: Record<string, string> = {
      'A selected student is no longer eligible': 'A selected student is no longer eligible. Update the roster and try again.',
      'A student roster requires a session that has not ended': 'Change the schedule to assign students to this session.',
      'Invalid session preparation': 'A selected resource is no longer available. Update the content and try again.',
    }
    return NextResponse.json({ error: messages[error.message] ?? 'Invalid online session details' }, { status: 400 })
  }
  if (error || typeof data !== 'string') return NextResponse.json({ error: 'Could not create the online session' }, { status: 500 })
  return NextResponse.json({ sessionId: data }, { status: 201 })
}

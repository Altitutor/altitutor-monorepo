import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const uuid = z.string().regex(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i)
const rosterSchema = z.object({
  expectedStudentIds: z.array(uuid).max(500),
  studentIds: z.array(uuid).max(500),
}).strict()

type Context = { params: Promise<{ sessionId: string }> }
type RosterDatabase = {
  rpc: (
    name: 'ucat_live_standalone_roster' | 'ucat_live_replace_standalone_roster',
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string } | null }>
}

async function authorize(context: Context) {
  const { sessionId } = await context.params
  if (!uuid.safeParse(sessionId).success) {
    return { ok: false as const, response: NextResponse.json({ error: 'Invalid session' }, { status: 400 }) }
  }
  const tutor = await requireUcatTutor()
  if (!tutor.ok) return tutor
  return { ok: true as const, sessionId, actorUserId: tutor.actorUserId }
}

export async function GET(request: Request, context: Context) {
  const auth = await authorize(context)
  if (!auth.ok) return auth.response
  const search = new URL(request.url).searchParams.get('search')?.trim().slice(0, 100) ?? ''
  const database = getServiceRoleClient() as unknown as RosterDatabase
  const { data, error } = await database.rpc('ucat_live_standalone_roster', {
    p_actor_user_id: auth.actorUserId,
    p_session_id: auth.sessionId,
    p_search: search,
  })
  if (error) return NextResponse.json({ error: 'Could not load student roster access' }, { status: 500 })
  return NextResponse.json(data)
}

export async function PUT(request: Request, context: Context) {
  const auth = await authorize(context)
  if (!auth.ok) return auth.response
  const input = rosterSchema.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid student roster' }, { status: 400 })

  const database = getServiceRoleClient() as unknown as RosterDatabase
  const { error } = await database.rpc('ucat_live_replace_standalone_roster', {
    p_actor_user_id: auth.actorUserId,
    p_session_id: auth.sessionId,
    p_expected_student_ids: input.data.expectedStudentIds,
    p_student_ids: input.data.studentIds,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'The roster is read-only for this session.' }, { status: 403 })
  if (error?.code === 'PT409') return NextResponse.json({ error: 'The student roster changed. Reload it and try again.' }, { status: 409 })
  if (error?.code === '22023') return NextResponse.json({ error: 'A selected student is no longer eligible.' }, { status: 400 })
  if (error) return NextResponse.json({ error: 'Could not save the student roster.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}

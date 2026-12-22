import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const lessonSchema = z.object({
  id: z.string().uuid().nullable(),
  expected_revision: z.number().int().nonnegative().nullable(),
  name: z.string().trim().min(1),
  resources: z.array(z.object({
    resource_kind: z.enum(['learning-module', 'question', 'stem', 'set', 'mock', 'skill-trainer']),
    resource_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  }).strict()),
}).strict().refine((lesson) => (lesson.id === null) === (lesson.expected_revision === null))

type LessonReadClient = {
  from: (name: 'vtutor_ucat_live_lessons') => {
    select: (columns: string) => {
      order: (column: 'name') => Promise<{ data: unknown; error: unknown }>
    }
  }
}

type LessonCommandClient = {
  rpc: (name: 'ucat_live_save_lesson', args: {
    p_actor_user_id: string
    p_lesson_id: string | null
    p_expected_revision: number | null
    p_name: string
    p_resources: z.infer<typeof lessonSchema>['resources']
  }) => Promise<{ data: unknown; error: { code?: string } | null }>
}

export async function GET() {
  const access = await requireUcatTutor()
  if (!access.ok) return access.response
  const client = access.userClient as unknown as LessonReadClient
  const { data, error } = await client.from('vtutor_ucat_live_lessons')
    .select('id,name,revision,updated_at,resources').order('name')
  if (error) return NextResponse.json({ error: 'Could not read Lessons' }, { status: 500 })
  return NextResponse.json({ lessons: data })
}

export async function POST(request: Request) {
  const access = await requireUcatTutor()
  if (!access.ok) return access.response
  const body = await request.json().catch(() => null)
  const parsed = lessonSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid Lesson' }, { status: 400 })
  const { data, error: claimsError } = await access.userClient.auth.getClaims()
  if (claimsError || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = getServiceRoleClient() as unknown as LessonCommandClient
  const { data: saved, error } = await service.rpc('ucat_live_save_lesson', {
    p_actor_user_id: data.claims.sub,
    p_lesson_id: parsed.data.id,
    p_expected_revision: parsed.data.expected_revision,
    p_name: parsed.data.name,
    p_resources: parsed.data.resources,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'UCAT tutor access required' }, { status: 403 })
  if (error?.code === 'PT409') return NextResponse.json({ error: 'Lesson has changed' }, { status: 409 })
  if (error?.code === '22023' || error?.code === '22P02') return NextResponse.json({ error: 'Invalid Lesson' }, { status: 400 })
  if (error) return NextResponse.json({ error: 'Could not save Lesson' }, { status: 500 })
  return NextResponse.json({ lesson: saved })
}

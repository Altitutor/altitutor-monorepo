import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import {
  UCAT_FILTER_NOT_IN_ANY_MOCK, UCAT_FILTER_NOT_IN_ANY_SET, UCAT_FILTER_NOT_IN_PRACTICE_POOL,
  UCAT_FILTER_NO_CATEGORY, UCAT_FILTER_PRACTICE_POOL,
} from '@/features/ucat/shared/lib/table-filter-sentinel'

const resourceKind = z.enum(['learning-module', 'skill-trainer', 'question', 'stem', 'set', 'mock'])
const catalogKind = z.enum(['lesson', 'learning-module', 'skill-trainer', 'questions', 'set', 'mock'])
const resourceId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const metadataInput = z.object({ sessionId: resourceId.nullable(), resources: z.array(z.object({ id: resourceId, kind: resourceKind })).min(1).max(100) })
const catalogInput = z.object({
  sessionId: resourceId.nullable(),
  kind: catalogKind,
  search: z.string().trim().max(200),
  page: z.coerce.number().int().min(1).max(10000),
})

const visibility = z.array(z.enum(['public', 'private'])).max(2).optional()
const sectionIds = z.array(resourceId).max(100).optional()
const rangeBound = z.tuple([z.number().finite()]).optional()
const questionCount = { question_count_min: rangeBound, question_count_max: rangeBound }
const catalogFilters = {
  lesson: z.object({}).strict(),
  'learning-module': z.object({
    section_id: z.array(z.union([resourceId, z.literal('__none__')])).max(100).optional(),
    visibility,
  }).strict(),
  'skill-trainer': z.object({ section_id: sectionIds }).strict(),
  questions: z.object({
    section_id: sectionIds,
    question_stem_category_id: z.array(z.union([resourceId, z.literal(UCAT_FILTER_NO_CATEGORY)])).max(100).optional(),
    question_tag_id: z.array(resourceId).max(100).optional(),
    question_set_id: z.array(z.union([resourceId, z.literal(UCAT_FILTER_NOT_IN_ANY_SET)])).max(100).optional(),
    visibility: z.array(z.enum(['public', 'private', UCAT_FILTER_PRACTICE_POOL, UCAT_FILTER_NOT_IN_PRACTICE_POOL])).max(4).optional(),
    ...questionCount,
  }).strict(),
  set: z.object({
    section: z.array(z.string().regex(/^\d+$/)).max(100).optional(),
    ucat_mock_id: z.array(z.union([resourceId, z.literal(UCAT_FILTER_NOT_IN_ANY_MOCK)])).max(100).optional(),
    visibility,
    time_limit: z.tuple([z.literal('__null__')]).optional(),
    time_limit_min: rangeBound,
    time_limit_max: rangeBound,
    stem_count_min: rangeBound,
    stem_count_max: rangeBound,
    ...questionCount,
  }).strict(),
  mock: z.object({ visibility }).strict(),
}

function decodeFilters(raw: string | null): unknown {
  if (raw === null) return {}
  if (raw.length > 9000) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

type CatalogRpc = {
  rpc: (
    name: 'ucat_live_resource_catalog_page',
    args: { p_actor_user_id: string; p_session_id: string | null; p_kind: string; p_search: string; p_offset: number; p_limit: number; p_filters: Record<string, unknown[] | undefined> },
  ) => Promise<{ data: unknown; error: { code?: string } | null }>
}

type MetadataRpc = {
  rpc: (
    name: 'ucat_live_resource_metadata',
    args: { p_actor_user_id: string; p_session_id: string | null; p_resources: z.infer<typeof metadataInput>['resources'] },
  ) => Promise<{ data: unknown; error: { code?: string } | null }>
}

const PAGE_SIZE = 25

async function authenticate() {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) {
    return { response: NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500 }) }
  }
  if (error || !data?.claims.sub) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  return { actor: data.claims.sub }
}

const headers = { 'Cache-Control': 'no-store' }

export async function GET(request: Request) {
  const access = await authenticate()
  if (access.response) return access.response
  const params = new URL(request.url).searchParams
  const input = catalogInput.safeParse({
    sessionId: params.get('sessionId'),
    kind: params.get('kind'),
    search: params.get('search') ?? '',
    page: params.get('page') ?? '1',
  })
  if (!input.success) {
    return NextResponse.json({ error: 'Invalid resource catalog request' }, { status: 400 })
  }
  const filters = catalogFilters[input.data.kind].safeParse(decodeFilters(params.get('filters')))
  if (!filters.success) {
    return NextResponse.json({ error: 'Invalid resource catalog filters' }, { status: 400 })
  }
  const service = getServiceRoleClient() as unknown as CatalogRpc
  const { data, error } = await service.rpc('ucat_live_resource_catalog_page', {
    p_actor_user_id: access.actor,
    p_session_id: input.data.sessionId,
    p_kind: input.data.kind,
    p_search: input.data.search,
    p_offset: (input.data.page - 1) * PAGE_SIZE,
    p_limit: PAGE_SIZE,
    p_filters: filters.data,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'UCAT resource access required' }, { status: 403 })
  if (error) return NextResponse.json({ error: 'Could not load this resource page' }, { status: 500 })
  return NextResponse.json(data, { headers })
}

export async function POST(request: Request) {
  const access = await authenticate()
  if (access.response) return access.response
  const input = metadataInput.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid resource lookup' }, { status: 400 })
  const service = getServiceRoleClient() as unknown as MetadataRpc
  const { data, error } = await service.rpc('ucat_live_resource_metadata', {
    p_actor_user_id: access.actor,
    p_session_id: input.data.sessionId,
    p_resources: input.data.resources,
  })
  if (error?.code === '42501') return NextResponse.json({ error: 'UCAT resource access required' }, { status: 403 })
  if (error) return NextResponse.json({ error: 'Could not read resource details' }, { status: 500 })
  return NextResponse.json({ items: data }, { headers })
}

import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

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

type CatalogRpc = {
  rpc: (
    name: 'ucat_live_resource_catalog_page',
    args: { p_actor_user_id: string; p_session_id: string | null; p_kind: string; p_search: string; p_offset: number; p_limit: number },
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
  if (!input.success || (input.data.kind === 'lesson' && !input.data.sessionId)) {
    return NextResponse.json({ error: 'Invalid resource catalog request' }, { status: 400 })
  }
  const service = getServiceRoleClient() as unknown as CatalogRpc
  const { data, error } = await service.rpc('ucat_live_resource_catalog_page', {
    p_actor_user_id: access.actor,
    p_session_id: input.data.sessionId,
    p_kind: input.data.kind,
    p_search: input.data.search,
    p_offset: (input.data.page - 1) * PAGE_SIZE,
    p_limit: PAGE_SIZE,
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

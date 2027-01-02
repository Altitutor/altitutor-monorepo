import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const headers = { 'Cache-Control': 'private, no-store' }
const assetSchema = z.object({ fileId: id, bucket: z.string().min(1), path: z.string().min(1) }).strict()
type FileRpcClient = { rpc: (name: 'ucat_live_cast_lesson_file_asset', args: { p_actor_user_id: string; p_session_id: string; p_generation: number }) => Promise<{ data: unknown; error: { code?: string } | null }> }

export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const query = new URL(request.url).searchParams
  const raw = query.get('generation')
  const generation = raw && /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN
  if (!id.safeParse(sessionId).success || !Number.isSafeInteger(generation) || [...query.keys()].some((key) => key !== 'generation') || query.getAll('generation').length !== 1) return NextResponse.json({ error: 'Invalid cast request' }, { status: 400, headers })
  const client = await createClient()
  const { data, error } = await client.auth.getClaims()
  const invalidJwt = error?.code === 'bad_jwt' || error?.code === 'invalid_jwt'
  if (error && !isUnauthenticatedSessionError(error) && (!invalidJwt || isJwtIssuedInFutureError(error))) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (error || !data?.claims.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  const { data: isTutor, error: tutorError } = await client.rpc('is_tutor')
  if (tutorError) return NextResponse.json({ error: 'Could not verify tutor access' }, { status: 500, headers })
  if (!isTutor) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers })
  try {
    const service = getServiceRoleClient()
    const fileClient = service as unknown as FileRpcClient
    const args = { p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_generation: generation }
    const found = await fileClient.rpc('ucat_live_cast_lesson_file_asset', args)
    if (found.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: found.error.code === '42501' ? 403 : found.error.code === 'PT409' ? 409 : 500, headers })
    const asset = assetSchema.parse(found.data)
    const signed = await service.storage.from(asset.bucket).createSignedUrl(asset.path, 60)
    if (signed.error || !signed.data?.signedUrl) throw new Error('Cast file unavailable')
    const current = await fileClient.rpc('ucat_live_cast_lesson_file_asset', args)
    if (current.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: current.error.code === '42501' ? 403 : current.error.code === 'PT409' ? 409 : 500, headers })
    if (JSON.stringify(assetSchema.parse(current.data)) !== JSON.stringify(asset)) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    return NextResponse.redirect(signed.data.signedUrl, { status: 307, headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

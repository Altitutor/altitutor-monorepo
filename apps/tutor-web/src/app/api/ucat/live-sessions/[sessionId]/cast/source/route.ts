import { isJwtIssuedInFutureError, isUnauthenticatedSessionError, parseExternalVideoEmbed } from '@altitutor/shared'
import type { Json } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prepareCastImages } from '@/features/ucat/live-teaching/server/cast-images'
import { prepareCastMath } from '@/features/ucat/live-teaching/server/cast-math'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
const headers = { 'Cache-Control': 'private, no-store' }
const assetsSchema = z.array(z.object({ fileId: id, path: z.string().min(1) }).strict())
const jsonSchema: z.ZodType<Json> = z.lazy(() => z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonSchema), z.record(z.string(), jsonSchema)]))
const projectionSchema = z.object({ stem: z.string(), prompt: z.string(), options: z.array(z.string()), stemRich: jsonSchema, promptRich: jsonSchema, optionsRich: z.array(jsonSchema) }).strict()
type SourceRpcClient = { rpc: (name: 'ucat_live_cast_presented_source', args: { p_actor_user_id: string; p_session_id: string; p_generation: number }) => Promise<{ data: unknown; error: { code?: string } | null }> }
const sourceSchema = z.object({
  sessionId: id, blockId: id, revision: z.number().int(), generation: z.number().int().positive(),
  sourceKind: z.enum(['question', 'trainer', 'content', 'file', 'video']), itemId: id, moduleBlockId: id.nullable().optional(),
  optionIds: z.array(z.string().min(1)), projection: projectionSchema,
  fileId: id.optional(), filename: z.string().nullable().optional(), mimeType: z.string().nullable().optional(), videoUrl: z.string().optional(),
})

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
    const args = { p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_generation: generation }
    const sourceClient = service as unknown as SourceRpcClient
    const found = await sourceClient.rpc('ucat_live_cast_presented_source', args)
    if (found.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: found.error.code === '42501' ? 403 : found.error.code === 'PT409' ? 409 : 500, headers })
    const source = sourceSchema.parse(found.data)
    const video = source.sourceKind === 'video' && source.videoUrl ? parseExternalVideoEmbed(source.videoUrl) : null
    if (source.sourceKind === 'video' && !video) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    if (source.sessionId !== sessionId || source.generation !== generation || source.optionIds.length !== source.projection.options.length || source.projection.optionsRich.length !== source.projection.options.length || new Set(source.optionIds).size !== source.optionIds.length || (source.sourceKind === 'file' && !source.fileId)) throw new Error('Invalid cast source')
    const foundAssets = await service.rpc('ucat_live_cast_presenter_assets', args)
    if (foundAssets.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: foundAssets.error.code === '42501' ? 403 : foundAssets.error.code === 'PT409' ? 409 : 500, headers })
    const assets = assetsSchema.parse(foundAssets.data)
    const rich = await prepareCastMath({ stemRich: source.projection.stemRich, promptRich: source.projection.promptRich, optionsRich: source.projection.optionsRich })
    const images = await prepareCastImages([rich.stemRich, rich.promptRich, ...rich.optionsRich], assets, async (path, expiresIn) => {
      const signed = await service.storage.from('ucat-images').createSignedUrl(path, expiresIn)
      if (signed.error || !signed.data?.signedUrl) throw new Error('Cast image unavailable')
      return signed.data.signedUrl
    })
    const currentAssets = await service.rpc('ucat_live_cast_presenter_assets', args)
    if (currentAssets.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: currentAssets.error.code === '42501' ? 403 : currentAssets.error.code === 'PT409' ? 409 : 500, headers })
    if (JSON.stringify(assetsSchema.parse(currentAssets.data)) !== JSON.stringify(assets)) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    const current = await sourceClient.rpc('ucat_live_cast_presented_source', args)
    if (current.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: current.error.code === '42501' ? 403 : current.error.code === 'PT409' ? 409 : 500, headers })
    if (JSON.stringify(sourceSchema.parse(current.data)) !== JSON.stringify(source)) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    return NextResponse.json({ ...source, ...(video ? { videoUrl: video.embedUrl } : {}), projection: { ...source.projection, stemRich: images[0], promptRich: images[1], optionsRich: images.slice(2) } }, { headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

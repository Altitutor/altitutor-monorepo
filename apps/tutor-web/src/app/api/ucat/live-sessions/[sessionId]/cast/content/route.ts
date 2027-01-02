import { isJwtIssuedInFutureError, isUnauthenticatedSessionError } from '@altitutor/shared'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prepareCastMath } from '@/features/ucat/live-teaching/server/cast-math'
import { prepareCastImages } from '@/features/ucat/live-teaching/server/cast-images'
import { createClient } from '@/shared/lib/supabase/server-ssr'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
const headers = { 'Cache-Control': 'private, no-store' }
const assetsSchema = z.array(z.object({ fileId: z.string().uuid(), path: z.string().min(1) }).strict())

export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params
  const query = new URL(request.url).searchParams
  const rawGeneration = query.get('generation')
  const generation = rawGeneration && /^[1-9]\d*$/.test(rawGeneration) ? Number(rawGeneration) : NaN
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
    const { data: projection, error: castError } = await service.rpc('ucat_live_cast_presenter_projection', {
      p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_generation: generation,
    })
    if (castError) return NextResponse.json({ error: 'Cast unavailable' }, { status: castError.code === '42501' ? 403 : castError.code === 'PT409' ? 409 : 500, headers })
    if (!projection || typeof projection !== 'object' || Array.isArray(projection)) throw new Error('Invalid cast projection')
    if (typeof projection.stem !== 'string' || typeof projection.prompt !== 'string' || !Array.isArray(projection.options) || !projection.options.every((option) => typeof option === 'string') || !Array.isArray(projection.optionsRich) || projection.stemRich === undefined || projection.promptRich === undefined) throw new Error('Invalid cast projection')
    const args = { p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_generation: generation }
    const found = await service.rpc('ucat_live_cast_presenter_assets', args)
    if (found.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: found.error.code === '42501' ? 403 : found.error.code === 'PT409' ? 409 : 500, headers })
    const assets = assetsSchema.parse(found.data)
    const rich = await prepareCastMath({ stemRich: projection.stemRich, promptRich: projection.promptRich, optionsRich: projection.optionsRich })
    const images = await prepareCastImages([rich.stemRich, rich.promptRich, ...rich.optionsRich], assets, async (path, expiresIn) => {
      const signed = await service.storage.from('ucat-images').createSignedUrl(path, expiresIn)
      if (signed.error || !signed.data?.signedUrl) throw new Error('Cast image unavailable')
      return signed.data.signedUrl
    })
    const currentAssets = await service.rpc('ucat_live_cast_presenter_assets', args)
    if (currentAssets.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: currentAssets.error.code === '42501' ? 403 : currentAssets.error.code === 'PT409' ? 409 : 500, headers })
    if (JSON.stringify(assetsSchema.parse(currentAssets.data)) !== JSON.stringify(assets)) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    const current = await service.rpc('ucat_live_cast_presenter_projection', {
      p_actor_user_id: data.claims.sub, p_session_id: sessionId, p_generation: generation,
    })
    if (current.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: current.error.code === '42501' ? 403 : current.error.code === 'PT409' ? 409 : 500, headers })
    if (JSON.stringify(current.data) !== JSON.stringify(projection)) return NextResponse.json({ error: 'Cast unavailable' }, { status: 409, headers })
    return NextResponse.json({ stem: projection.stem, prompt: projection.prompt, options: projection.options, stemRich: images[0], promptRich: images[1], optionsRich: images.slice(2) }, { headers })
  } catch {
    return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers })
  }
}

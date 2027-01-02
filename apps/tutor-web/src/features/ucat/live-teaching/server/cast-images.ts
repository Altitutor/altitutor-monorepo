import type { Json } from '@altitutor/shared'

export type CastImageAsset = { fileId: string; path: string }
export const CAST_IMAGE_URL_SECONDS = 60

type ImageSigner = (path: string, expiresIn: number) => Promise<string>

export async function prepareCastImages(documents: Json[], assets: CastImageAsset[], sign: ImageSigner): Promise<Json[]> {
  const urls = new Map<string, string>()
  for (const asset of assets) {
    if (urls.has(asset.fileId)) throw new Error('Duplicate cast image')
    const url = await sign(asset.path, CAST_IMAGE_URL_SECONDS)
    if (!url) throw new Error('Cast image unavailable')
    urls.set(asset.fileId, url)
  }
  function replace(value: Json): Json {
    if (Array.isArray(value)) return value.map(replace)
    if (!value || typeof value !== 'object') return value
    const result: { [key: string]: Json | undefined } = {}
    for (const [key, child] of Object.entries(value)) result[key] = child === undefined ? undefined : replace(child)
    if (result.type === 'image') {
      const attrs = result.attrs
      if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs) || typeof attrs.fileId !== 'string') throw new Error('Cast image unavailable')
      const url = urls.get(attrs.fileId)
      if (!url) throw new Error('Cast image unavailable')
      result.attrs = { ...attrs, src: url }
    }
    return result
  }
  return documents.map(replace)
}

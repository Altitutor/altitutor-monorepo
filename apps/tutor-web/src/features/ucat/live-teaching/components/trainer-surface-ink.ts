import type { UcatCastInkPoint, UcatCastInkRegion } from '@altitutor/ui'

type Bounds = { x: number; y: number; width: number; height: number }
type Anchor = { region: UcatCastInkRegion; bounds: Bounds }

export function trainerSurfaceStroke(points: readonly UcatCastInkPoint[], surface: Bounds, anchors: readonly Anchor[]): { region: UcatCastInkRegion; points: UcatCastInkPoint[]; surface: true; anchor?: Bounds } | null {
  if (!points.length || surface.width <= 0 || surface.height <= 0) return null
  const first = { x: surface.x + points[0].x * surface.width, y: surface.y + points[0].y * surface.height }
  const valid = anchors.filter(({ bounds }) => bounds.width > 0 && bounds.height > 0)
  const distance = ({ bounds }: Anchor) => Math.hypot(Math.max(bounds.x - first.x, 0, first.x - bounds.x - bounds.width), Math.max(bounds.y - first.y, 0, first.y - bounds.y - bounds.height))
  const nearest = valid.reduce<Anchor | null>((best, anchor) => !best || distance(anchor) < distance(best) ? anchor : best, null)
  if (!nearest) return { region: 'surface', points: [...points], surface: true }
  const clamp = (value: number) => Math.max(0, Math.min(1, value))
  const left = clamp((nearest.bounds.x - surface.x) / surface.width), top = clamp((nearest.bounds.y - surface.y) / surface.height)
  const right = clamp((nearest.bounds.x + nearest.bounds.width - surface.x) / surface.width), bottom = clamp((nearest.bounds.y + nearest.bounds.height - surface.y) / surface.height)
  if (right <= left || bottom <= top) return { region: 'surface', points: [...points], surface: true }
  return { region: nearest.region, surface: true, points: [...points], anchor: { x: left, y: top, width: right - left, height: bottom - top } }
}

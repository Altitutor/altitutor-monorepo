export type UcatCastSource = {
  sessionId: string;
  blockId: string;
  revision: number;
  generation: number;
  sourceKind: "question" | "trainer";
  itemId: string;
};

export type UcatCastInkRegion = "stem" | "prompt" | "surface" | `option:${string}`;
export type UcatCastInkPoint = { x: number; y: number };
export type UcatCastInkStroke = {
  source: UcatCastSource;
  region: UcatCastInkRegion;
  points: readonly UcatCastInkPoint[];
  surface?: true;
  anchor?: UcatCastRegionBounds;
};
export type UcatCastRegionBounds = { x: number; y: number; width: number; height: number };

export function ucatCastRegionPoint(point: UcatCastInkPoint, bounds: UcatCastRegionBounds): UcatCastInkPoint | null {
  if (![point.x, point.y, bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return null;
  const x = (point.x - bounds.x) / bounds.width;
  const y = (point.y - bounds.y) / bounds.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

export function projectUcatCastStroke(stroke: UcatCastInkStroke, source: UcatCastSource, regions: ReadonlyMap<UcatCastInkRegion, UcatCastRegionBounds>): UcatCastInkPoint[] | null {
  if (stroke.source.sessionId !== source.sessionId || stroke.source.blockId !== source.blockId || stroke.source.revision !== source.revision || stroke.source.generation !== source.generation || stroke.source.sourceKind !== source.sourceKind || stroke.source.itemId !== source.itemId) return null;
  const bounds = regions.get(stroke.region);
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0 || !stroke.points.length) return null;
  if (stroke.surface && source.sourceKind !== "trainer") return null;
  if (stroke.points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) return null;
  if (stroke.surface && stroke.anchor) {
    const surface = regions.get("surface"), anchor = stroke.anchor;
    if (!surface || ![anchor.x, anchor.y, anchor.width, anchor.height, surface.x, surface.y, surface.width, surface.height].every(Number.isFinite) || anchor.x < 0 || anchor.y < 0 || anchor.width <= 0 || anchor.height <= 0 || anchor.x + anchor.width > 1 || anchor.y + anchor.height > 1 || surface.width <= 0 || surface.height <= 0 || bounds.x < surface.x || bounds.y < surface.y || bounds.x + bounds.width > surface.x + surface.width || bounds.y + bounds.height > surface.y + surface.height) return null;
    const axis = (value: number, start: number, size: number, target: number, targetSize: number, origin: number, length: number) => {
      if (value < start) return origin + (target - origin) * value / start;
      if (value <= start + size) return target + targetSize * (value - start) / size;
      return target + targetSize + (origin + length - target - targetSize) * (value - start - size) / (1 - start - size);
    };
    return stroke.points.map((point) => ({ x: axis(point.x, anchor.x, anchor.width, bounds.x, bounds.width, surface.x, surface.width), y: axis(point.y, anchor.y, anchor.height, bounds.y, bounds.height, surface.y, surface.height) }));
  }
  return stroke.points.map((point) => ({ x: bounds.x + point.x * bounds.width, y: bounds.y + point.y * bounds.height }));
}

import { projectUcatCastStroke, ucatCastRegionPoint, type UcatCastInkStroke, type UcatCastSource } from '../ucat-cast-ink'

const source: UcatCastSource = {
  sessionId: '50000000-0000-0000-0000-000000000005',
  blockId: 'a5980000-0000-4000-8000-000000000034',
  revision: 2,
  generation: 3,
  sourceKind: 'question', itemId: 'b6fca339-3b3c-21de-c209-df157db4c55d',
}

it('DEV-598 maps ink through the same content region rather than the window bounds', () => {
  const point = ucatCastRegionPoint({ x: 300, y: 170 }, { x: 100, y: 120, width: 400, height: 200 })
  expect(point).toEqual({ x: 0.5, y: 0.25 })
  if (!point) throw new Error('Point is outside the content region')
  const stroke: UcatCastInkStroke = { source, region: 'prompt', points: [point] }
  expect(projectUcatCastStroke(stroke, source, new Map([['prompt', { x: 50, y: 80, width: 600, height: 400 }]]))).toEqual([{ x: 350, y: 180 }])
})

it('DEV-598 discards ink when the source or content region changes', () => {
  const stroke: UcatCastInkStroke = { source, region: 'stem', points: [{ x: 0.5, y: 0.25 }] }
  const bounds = new Map([['stem' as const, { x: 0, y: 0, width: 600, height: 400 }]])
  expect(projectUcatCastStroke(stroke, { ...source, generation: 4 }, bounds)).toBeNull()
  expect(projectUcatCastStroke(stroke, { ...source, itemId: 'a5980000-0000-4000-8000-000000000101' }, bounds)).toBeNull()
  expect(projectUcatCastStroke(stroke, { ...source, sourceKind: 'trainer' }, bounds)).toBeNull()
  expect(projectUcatCastStroke(stroke, source, new Map())).toBeNull()
  expect(ucatCastRegionPoint({ x: 99, y: 170 }, { x: 100, y: 120, width: 400, height: 200 })).toBeNull()
})

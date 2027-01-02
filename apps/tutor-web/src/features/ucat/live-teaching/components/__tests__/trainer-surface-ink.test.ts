import { trainerSurfaceStroke } from '../trainer-surface-ink'
import { projectUcatCastStroke } from '@altitutor/ui'

it('DEV-598 carries item-surface ink outside the trainer content without accepting it for questions', () => {
  const mapped = trainerSurfaceStroke([{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.2 }], { x: 100, y: 100, width: 400, height: 200 }, [{ region: 'prompt', bounds: { x: 200, y: 120, width: 100, height: 40 } }])
  expect(mapped).toMatchObject({ region: 'prompt', surface: true, points: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.2 }], anchor: { x: 0.25, y: 0.1, width: 0.25 } })
  expect(mapped?.anchor?.height).toBeCloseTo(0.2)
  if (!mapped) throw new Error('Surface stroke missing')
  const source = { sessionId: '50000000-0000-0000-0000-000000000001', blockId: 'a5980000-0000-4000-8000-000000000034', revision: 2, generation: 3, sourceKind: 'trainer' as const, itemId: 'b1000001-0000-4000-8000-000000000041' }
  const regions = new Map([['prompt' as const, { x: 400, y: 200, width: 100, height: 40 }], ['surface' as const, { x: 0, y: 0, width: 800, height: 480 }]])
  const projected = projectUcatCastStroke({ ...mapped, source }, source, regions)
  expect(projected?.[0].x).toBeCloseTo(160)
  expect(projected?.[0].y).toBeCloseTo(220)
  expect(projected?.[1].x).toBeCloseTo(320)
  expect(projected?.[1].y).toBeCloseTo(220)
  const edges = { ...mapped, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }
  expect(projectUcatCastStroke({ ...edges, source }, source, regions)).toEqual([{ x: 0, y: 0 }, { x: 800, y: 480 }])
  expect(projectUcatCastStroke({ ...mapped, source }, { ...source, itemId: 'b1000001-0000-4000-8000-000000000042' }, regions)).toBeNull()
  const question = { ...source, sourceKind: 'question' as const }
  expect(projectUcatCastStroke({ ...mapped, source: question }, question, regions)).toBeNull()
  expect(trainerSurfaceStroke([{ x: 0.3, y: 0.4 }], { x: 0, y: 0, width: 500, height: 200 }, [])).toEqual({ region: 'surface', points: [{ x: 0.3, y: 0.4 }], surface: true })
})

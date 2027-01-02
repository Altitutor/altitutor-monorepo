/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { transpileModule, ModuleKind, ScriptTarget } from 'typescript'

jest.setTimeout(30_000)

it('DEV-598 keeps whole-surface trainer ink visible around a multiline passage', async () => {
  const root = resolve(process.cwd(), '../../packages/ui/src/components')
  const compile = (name: string) => transpileModule(readFileSync(resolve(root, name), 'utf8'), { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } })
  try {
    await page.setContent('<canvas width="800" height="480"></canvas>')
    await page.addScriptTag({ content: `window.ink = (() => { const exports = {}; ${compile('ucat-cast-ink.ts')}; return exports })(); window.renderer = (() => { const exports = {}; ${compile('ucat-cast-rich-canvas.ts')}; return exports })();` })
    const result = await page.evaluate(async () => {
      const api = window as unknown as { renderer: { drawUcatRichCast: (canvas: HTMLCanvasElement, projection: object, signal: AbortSignal | undefined, regions: object) => Promise<void> }; ink: { projectUcatCastStroke: (stroke: object, source: object, regions: Map<string, object>) => { x: number; y: number }[] | null } }
      const canvas = document.querySelector('canvas')
      if (!canvas) throw new Error('Canvas missing')
      const source = { sessionId: '50000000-0000-0000-0000-000000000001', blockId: 'a5980000-0000-4000-8000-000000000034', revision: 2, generation: 3, sourceKind: 'trainer', itemId: 'b1000001-0000-4000-8000-000000000022' }
      const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hospital staff reviewed the budget.' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'The budget was approved before April.' }] }] }
      const projection = { stem: 'Hospital staff reviewed the budget. The budget was approved before April.', prompt: 'budget', options: [], stemRich: doc, promptRich: null, optionsRich: [] }
      let regions = new Map<string, { x: number; y: number; width: number; height: number }>()
      await api.renderer.drawUcatRichCast(canvas, projection, undefined, { optionIds: [], tight: true, onLayout: (value: typeof regions) => { regions = value } })
      const stroke = { source, region: 'stem', surface: true, anchor: { x: 0.2, y: 0.2, width: 0.4, height: 0.2 }, points: [{ x: 0.02, y: 0.98 }, { x: 0.98, y: 0.98 }] }
      const points = api.ink.projectUcatCastStroke(stroke, source, regions)
      if (!points) throw new Error('Surface stroke rejected')
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas context missing')
      context.strokeStyle = '#2563eb'; context.lineWidth = 3; context.beginPath(); context.moveTo(points[0].x, points[0].y); context.lineTo(points[1].x, points[1].y); context.stroke()
      return { points, stem: regions.get('stem') }
    })
    expect(result.points[0].x).toBeGreaterThan(20)
    expect(result.points[1].x).toBeLessThan(780)
    expect(result.points[0].y).toBeLessThan(460)
    expect(result.points[0].y).toBeGreaterThan((result.stem?.y ?? 0) + (result.stem?.height ?? 0))
    if (process.env.PRIVATE_EVIDENCE) await page.screenshot({ path: resolve(process.env.PRIVATE_EVIDENCE, 'trainer-surface-final-harness.png') })
  } finally { await page.close(); await browser.close() }
})

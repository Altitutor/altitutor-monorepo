/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { transpileModule, ModuleKind, ScriptTarget } from 'typescript'

jest.setTimeout(30_000)

it('DEV-598 maps a question stroke onto the rendered prompt and rejects a changed presented source', async () => {
  const root = resolve(process.cwd(), '../../packages/ui/src/components')
  const compile = (name: string) => transpileModule(readFileSync(resolve(root, name), 'utf8'), { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } })
  try {
    await page.setContent('<canvas width="800" height="480"></canvas>')
    await page.addScriptTag({ content: `window.ink = (() => { const exports = {}; ${compile('ucat-cast-ink.ts')}; return exports })(); window.renderer = (() => { const exports = {}; ${compile('ucat-cast-rich-canvas.ts')}; return exports })();` })
    const observed = await page.evaluate(async () => {
      const api = window as unknown as { renderer: { drawUcatRichCast: (canvas: HTMLCanvasElement, projection: object, signal: AbortSignal | undefined, regions: object) => Promise<void> }; ink: { ucatCastRegionPoint: (point: object, bounds: object) => object; projectUcatCastStroke: (stroke: object, source: object, regions: Map<string, object>) => { x: number; y: number }[] | null } }
      const canvas = document.querySelector('canvas')
      if (!canvas) throw new Error('Canvas missing')
      const source = { sessionId: '50000000-0000-0000-0000-000000000005', blockId: 'a5980000-0000-4000-8000-000000000034', revision: 2, generation: 3, sourceKind: 'question', itemId: 'b6fca339-3b3c-21de-c209-df157db4c55d' }
      const projection = { stem: 'Every clinician has completed safety training.', prompt: 'Which conclusion follows?', options: ['Every clinician is trained.'], stemRich: null, promptRich: null, optionsRich: [null] }
      let regions = new Map<string, { x: number; y: number; width: number; height: number }>()
      await api.renderer.drawUcatRichCast(canvas, projection, undefined, { optionIds: ['a5980000-0000-4000-8000-000000000025'], onLayout: (value: typeof regions) => { regions = value } })
      const prompt = regions.get('prompt'); const stem = regions.get('stem'); const option = regions.get('option:a5980000-0000-4000-8000-000000000025')
      if (!prompt || !stem || !option) throw new Error('Content region missing')
      const point = api.ink.ucatCastRegionPoint({ x: 300, y: 170 }, { x: 100, y: 120, width: 400, height: 200 })
      const stroke = { source, region: 'prompt', points: [point] }
      const projected = api.ink.projectUcatCastStroke(stroke, source, regions)
      const stale = api.ink.projectUcatCastStroke(stroke, { ...source, generation: 4 }, regions)
      return { prompt, stem, option, projected, stale }
    })
    expect(observed.stem.y + observed.stem.height).toBeLessThanOrEqual(observed.prompt.y)
    expect(observed.prompt.y + observed.prompt.height).toBeLessThanOrEqual(observed.option.y)
    expect(observed.projected).toEqual([{ x: observed.prompt.x + observed.prompt.width / 2, y: observed.prompt.y + observed.prompt.height / 4 }])
    expect(observed.stale).toBeNull()
  } finally { await page.close(); await browser.close() }
})

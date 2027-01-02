/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { transpileModule, ModuleKind, ScriptTarget } from 'typescript'

jest.setTimeout(30_000)

it('DEV-598 projects current trainer ink onto its question and rejects another item', async () => {
  const root = resolve(process.cwd(), '../../packages/ui/src/components')
  const compile = (name: string) => transpileModule(readFileSync(resolve(root, name), 'utf8'), { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } })
  try {
    await page.setContent('<canvas width="800" height="480"></canvas>')
    await page.addScriptTag({ content: `window.ink = (() => { const exports = {}; ${compile('ucat-cast-ink.ts')}; return exports })(); window.renderer = (() => { const exports = {}; ${compile('ucat-cast-rich-canvas.ts')}; return exports })();` })
    const observed = await page.evaluate(async () => {
      const api = window as unknown as { renderer: { drawUcatRichCast: (canvas: HTMLCanvasElement, projection: object, signal: AbortSignal | undefined, regions: object) => Promise<void> }; ink: { projectUcatCastStroke: (stroke: object, source: object, regions: Map<string, object>) => { x: number; y: number }[] | null } }
      const canvas = document.querySelector('canvas')
      if (!canvas) throw new Error('Canvas missing')
      const source = { sessionId: '50000000-0000-0000-0000-000000000001', blockId: 'a5980000-0000-4000-8000-000000000034', revision: 2, generation: 3, sourceKind: 'trainer', itemId: 'b1000001-0000-4000-8000-000000000041' }
      const projection = { stem: '', prompt: '17 + 8', options: [], stemRich: null, promptRich: null, optionsRich: [] }
      let regions = new Map<string, { x: number; y: number; width: number; height: number }>()
      await api.renderer.drawUcatRichCast(canvas, projection, undefined, { optionIds: [], tight: true, onLayout: (value: typeof regions) => { regions = value } })
      const prompt = regions.get('prompt')
      if (!prompt) throw new Error('Trainer prompt region missing')
      const stroke = { source, region: 'prompt', points: [{ x: 0.5, y: 0.5 }] }
      const projected = api.ink.projectUcatCastStroke(stroke, source, regions)
      const otherItem = api.ink.projectUcatCastStroke(stroke, { ...source, itemId: 'b1000001-0000-4000-8000-000000000042' }, regions)
      return { prompt, projected, otherItem }
    })
    expect(observed.prompt.width).toBeLessThan(100)
    expect(observed.projected).toEqual([{ x: observed.prompt.x + observed.prompt.width / 2, y: observed.prompt.y + observed.prompt.height / 2 }])
    expect(observed.otherItem).toBeNull()
  } finally { await page.close(); await browser.close() }
})

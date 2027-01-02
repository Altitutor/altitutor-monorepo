/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { transpileModule, ModuleKind, ScriptTarget } from 'typescript'

it('DEV-598 renders the unlabeled Numpad target keys on the audience canvas', async () => {
  const source = readFileSync(resolve(process.cwd(), '../../packages/ui/src/components/ucat-cast-rich-canvas.ts'), 'utf8')
  const bundle = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } })
  try {
    await page.setContent('<canvas id="cast" width="800" height="480"></canvas>')
    await page.addScriptTag({ content: `const exports = {}; ${bundle}; window.castRenderer = exports.drawUcatRichCast;` })
    const rendered = await page.evaluate(async () => {
      const text: string[] = []
      const fill = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (value, x, y, maxWidth) {
        text.push(value)
        return fill.call(this, value, x, y, maxWidth ?? 10000)
      }
      const canvas = document.querySelector<HTMLCanvasElement>('#cast')!
      const draw = (window as unknown as { castRenderer: (canvas: HTMLCanvasElement, projection: object) => Promise<void> }).castRenderer
      await draw(canvas, { stem: '', prompt: '1 2 × 5 MRC', options: [], stemRich: null, promptRich: null, optionsRich: [] })
      return text.join('')
    })
    expect(rendered.trim()).toBe('1 2 × 5 MRC')
    if (process.env.UCAT_CAST_EVIDENCE) await page.screenshot({ path: resolve(process.env.UCAT_CAST_EVIDENCE, 'numpad-cast-after.png') })
  } finally {
    await page.close()
    await browser.close()
  }
})

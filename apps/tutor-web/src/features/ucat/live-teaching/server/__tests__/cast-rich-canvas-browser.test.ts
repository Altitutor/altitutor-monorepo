/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { transpileModule, ModuleKind, ScriptTarget } from 'typescript'

jest.setTimeout(30_000)

it('DEV-598 renders allowed text, table, prepared math and linked image into an exportable canvas', async () => {
  const source = readFileSync(resolve(process.cwd(), '../../packages/ui/src/components/ucat-cast-rich-canvas.ts'), 'utf8')
  const bundle = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText
  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 800, height: 480 } })
  try {
    await page.setContent('<canvas id="cast" width="800" height="480"></canvas>')
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 80; canvas.height = 30
      const context = canvas.getContext('2d')!
      context.fillStyle = '#fff'; context.fillRect(0, 0, 80, 30)
      context.strokeStyle = '#000'; context.lineWidth = 3; context.beginPath(); context.moveTo(5, 15); context.lineTo(75, 15); context.stroke()
      return canvas.toDataURL('image/png')
    })
    await page.route('http://cast-fixture.local/diagram.png', (route) => route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(png.split(',')[1], 'base64') }))
    await page.addScriptTag({ content: `const exports = {}; ${bundle}; window.castRenderer = exports.drawUcatRichCast;` })
    const result = await page.evaluate(async (math) => {
      const calls: { text: string; font: string; y: number }[] = []
      let borders = 0, images = 0
      const originalText = CanvasRenderingContext2D.prototype.fillText
      const originalBorder = CanvasRenderingContext2D.prototype.strokeRect
      const originalImage = CanvasRenderingContext2D.prototype.drawImage
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) { calls.push({ text, font: this.font, y }); return originalText.call(this, text, x, y, maxWidth ?? 10000) }
      CanvasRenderingContext2D.prototype.strokeRect = function (x, y, width, height) { borders++; return originalBorder.call(this, x, y, width, height) }
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'drawImage', { configurable: true, value: function (this: CanvasRenderingContext2D, ...args: unknown[]) { images++; return Reflect.apply(originalImage, this, args) } })
      const render = (window as unknown as { castRenderer: (canvas: HTMLCanvasElement, projection: unknown, signal?: AbortSignal) => Promise<void> }).castRenderer
      const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
      const cell = (value: string, type = 'tableCell') => ({ type, content: [text(value)] })
      const projection = { stem: '', prompt: 'Find the length', options: ['12 cm'], stemRich: null, promptRich: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Find the length', marks: [{ type: 'bold' }] }] }, { type: 'blockMath', attrs: { pdfMathSrc: math } }, { type: 'image', attrs: { src: 'http://cast-fixture.local/diagram.png', fileId: 'a5980000-0000-4000-8000-000000000025' } }, { type: 'table', content: [{ type: 'tableRow', content: [cell('Length', 'tableHeader'), cell('Unit', 'tableHeader')] }, { type: 'tableRow', content: [cell('12'), cell('cm')] }] }] }, optionsRich: [{ type: 'doc', content: [{ type: 'text', text: '12 cm' }] }] }
      const canvas = document.querySelector<HTMLCanvasElement>('#cast')!
      await render(canvas, projection)
      const context = canvas.getContext('2d')!
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
      let dark = 0
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) dark++
      const exported = canvas.toDataURL('image/png')
      const controller = new AbortController(); controller.abort()
      const untouched = document.createElement('canvas'); untouched.width = 800; untouched.height = 480
      await render(untouched, projection, controller.signal)
      return { calls, borders, images, dark, exported: exported.length, abortedPixel: untouched.getContext('2d')!.getImageData(0, 0, 1, 1).data[3] }
    }, png)
    expect(result.calls.some((call) => call.text === 'Find' && call.font.includes('bold'))).toBe(true)
    expect(result.calls.map((call) => call.text).join('')).toContain('Length')
    expect(result.calls.map((call) => call.text).join('')).toContain('Unit')
    expect(result.calls.map((call) => call.text).join('')).toContain('12 cm')
    expect(result.calls.find((call) => call.text === 'A.')?.y).toBe(result.calls.filter((call) => call.text === '12').at(-1)?.y)
    expect(result.borders).toBe(4)
    expect(result.images).toBe(2)
    expect(result.dark).toBeGreaterThan(100)
    expect(result.exported).toBeGreaterThan(1000)
    expect(result.abortedPixel).toBe(0)
  } finally {
    await page.close()
    await browser.close()
  }
})

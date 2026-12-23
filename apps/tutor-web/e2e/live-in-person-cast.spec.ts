import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

test('DEV-598: an in-person cast shows an uploaded Lesson image and question ink without tutor controls', async ({ page, context }) => {
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1', 'Requires an owned disposable database')
  test.setTimeout(180_000)
  const db = process.env.DATABASE_URL
  const evidence = process.env.PRIVATE_EVIDENCE
  if (!db || !db.includes('127.0.0.1') || !evidence) throw new Error('Owned database and evidence folder required')
  const env = { ...process.env }
  delete env.PGHOSTADDR; delete env.PGSERVICE; delete env.PGSERVICEFILE
  const sql = (query: string) => execFileSync('psql', [db, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], { env, encoding: 'utf8' }).trim()
  const session = 'a5980000-0000-4000-8000-000000000251'
  const tutor = '00000000-0000-0000-0000-000000000010'
  const moduleId = 'f2000000-0000-4000-8000-000000000001'
  sql(`DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; SELECT set_config('request.jwt.claims','{"sub":"${tutor}","role":"authenticated"}',false); SELECT public.tutor_ucat_replace_learning_module_blocks_with_live_images('${moduleId}',jsonb_build_array(jsonb_build_object('block_type','text','index',0,'content',jsonb_build_object('body',jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text','Cast teaching image'))))))),jsonb_build_object('block_type','question','index',1,'question_id','b6fca339-3b3c-21de-c209-df157db4c55d','content','{}'::jsonb)));`)
  if (process.env.TUTOR_E2E_BREAK_CAST_INK === '1') {
    await context.addInitScript(() => {
      const send = BroadcastChannel.prototype.postMessage
      BroadcastChannel.prototype.postMessage = function (value: unknown) {
        if (value && typeof value === 'object' && 'type' in value && value.type === 'ink') return
        return send.call(this, value)
      }
    })
  }
  const blocked: string[] = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue()
    blocked.push(url.hostname)
    return route.abort()
  })
  let display: typeof page | undefined
  try {
    await page.goto(`/login?next=/ucat/learning-modules/${moduleId}`, { waitUntil: 'domcontentloaded' })
    await page.getByPlaceholder('Enter your email').fill('john.doe@altitutor.test')
    await page.getByPlaceholder('Enter your password').fill('test-password')
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page).toHaveURL(new RegExp(`/ucat/learning-modules/${moduleId}`), { timeout: 60_000 })
    const editor = page.locator('.ProseMirror').first()
    await expect(editor).toBeVisible({ timeout: 60_000 })
    await editor.click()
    const image = readFileSync(resolve(process.env.PROJECT_WORKTREE!, 'apps/ucat-app/assets/images/icon.png')).toString('base64')
    const upload = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/ucat/images' && response.request().method() === 'POST')
    await editor.evaluate((element, base64) => {
      const bytes = Uint8Array.from(atob(base64), (value) => value.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'teaching-image.png', { type: 'image/png' }))
      const bounds = element.getBoundingClientRect()
      element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.x + 20, clientY: bounds.y + 20 }))
    }, image)
    expect((await upload).status()).toBe(200)
    await expect(editor.locator('img')).toBeVisible()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page).toHaveURL(/\/ucat\/learning-modules$/, { timeout: 30_000 })
    expect(Number(sql(`SELECT count(*) FROM public.ucat_live_authored_image_links WHERE source_kind='lesson' AND source_id IN (SELECT id FROM public.ucat_learning_module_blocks WHERE learning_module_id='${moduleId}' AND deleted_at IS NULL)`))).toBe(1)
    sql(`SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(jsonb_build_object('resource_kind','learning-module','resource_id','${moduleId}'))); SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_start('${tutor}','${session}');`)
    await page.goto(`/ucat/sessions/${session}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('button', { name: 'Open cast window' })).toBeVisible({ timeout: 60_000 })
    const popup = page.waitForEvent('popup')
    await page.getByRole('button', { name: 'Open cast window' }).click()
    display = await popup
    await display.setViewportSize({ width: 1280, height: 800 })
    const contentResponse = display.waitForResponse((response) => response.url().includes('/cast/source?') && response.status() === 200)
    await page.getByRole('button', { name: 'Present text' }).click()
    const content = await contentResponse
    const contentBody = await content.json()
    expect(contentBody.sourceKind).toBe('content')
    expect(JSON.stringify(contentBody.projection)).toContain('Cast teaching image')
    expect(JSON.stringify(contentBody.projection)).toContain('ucat-images')
    const canvas = display.getByLabel('Presented content')
    await expect(canvas).toBeVisible()
    const blankCanvas = await display.evaluate(() => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; return c.toDataURL() })
    await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())).not.toBe(blankCanvas)
    await display.screenshot({ path: resolve(evidence, 'in-person-cast-image-953.png'), animations: 'disabled' })
    await expect(display.getByRole('navigation')).toHaveCount(0)
    await expect(display.getByRole('button')).toHaveCount(0)
    const imageCanvas = await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())
    sql(`DELETE FROM public.ucat_live_authored_image_links WHERE source_kind='lesson' AND source_id IN (SELECT id FROM public.ucat_learning_module_blocks WHERE learning_module_id='${moduleId}' AND deleted_at IS NULL)`)
    await expect(display.getByRole('status')).toContainText('unavailable', { timeout: 15_000, ignoreCase: true })
    await expect(canvas).toHaveCount(0)
    await expect(page.getByRole('alert').filter({ hasText: 'Cast unavailable' })).toBeVisible()
    const reselect = page.waitForResponse((response) => response.url().endsWith('/cast/present') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Retry cast' }).click()
    expect((await reselect).status()).toBe(409)
    await expect(display.getByRole('status')).toContainText('unavailable', { timeout: 15_000, ignoreCase: true })
    await expect(canvas).toHaveCount(0)
    await expect(page.getByRole('alert').filter({ hasText: 'Cast unavailable' })).toBeVisible()
    const questionResponse = display.waitForResponse(async (response) => response.url().includes('/cast/source?') && response.status() === 200 && (await response.json()).sourceKind === 'question')
    await page.getByRole('button', { name: 'Present question' }).click()
    const question = await questionResponse
    const questionBody = await question.json()
    expect(questionBody.generation).not.toBe(contentBody.generation)
    expect(JSON.stringify(questionBody)).not.toMatch(/answerExplanation|answerKey|correctAnswer/)
    await expect(canvas).toBeVisible()
    await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())).not.toBe(imageCanvas)
    await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL())).not.toBe(blankCanvas)
    const bluePixels = () => canvas.evaluate((element: HTMLCanvasElement) => { const context = element.getContext('2d')!; const pixels = context.getImageData(0, 0, element.width, element.height).data; let count = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 37 && pixels[i + 1] === 99 && pixels[i + 2] === 235) count++; return count })
    const beforeInk = await bluePixels()
    const region = page.locator('svg[aria-label="Stem ink"]').first()
    await expect(region).toBeVisible()
    await page.getByRole('group', { name: 'Pencil tools' }).getByRole('button', { name: 'Pen', exact: true }).click()
    await region.scrollIntoViewIfNeeded()
    const bounds = await region.boundingBox()
    if (!bounds) throw new Error('Question ink region is not visible')
    const pointer = await context.newCDPSession(page)
    const x = bounds.x + bounds.width * 0.3, y = bounds.y + bounds.height * 0.3
    await pointer.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' })
    await pointer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 100, y: y + 20, button: 'left', buttons: 1, pointerType: 'pen' })
    await pointer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 100, y: y + 20, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' })
    await expect(region.locator('[data-ink-tool="pen"]')).toHaveCount(1)
    await expect.poll(bluePixels).toBeGreaterThan(beforeInk)
    await display.screenshot({ path: resolve(evidence, 'in-person-cast-ink-953.png'), animations: 'disabled' })
    await page.getByRole('button', { name: 'End session', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click()
    await expect(display.getByRole('status')).toContainText('unavailable', { timeout: 15_000, ignoreCase: true })
    await expect(display.getByLabel('Presented content')).toHaveCount(0)
    expect(blocked.filter((host) => /daily\.co|youtube\.com|vimeo\.com/i.test(host))).toEqual([])
  } catch (error) {
    await page.screenshot({ path: resolve(evidence, 'in-person-cast-tutor-failure-953.png'), animations: 'disabled' }).catch(() => {})
    await display?.screenshot({ path: resolve(evidence, 'in-person-cast-display-failure-953.png'), animations: 'disabled' }).catch(() => {})
    throw error
  }
})

import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'

test('DEV-598: trainer cast ink follows the current item and clears on authorization loss', async ({ page, context }, info) => {
  const session = process.env.TUTOR_E2E_LIVE_TRAINER_SESSION_ID
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1' || !session, 'Requires an owned started skill trainer session')
  test.setTimeout(180_000)
  if (process.env.TUTOR_E2E_BREAK_CAST_INK === '1') {
    await context.addInitScript(() => {
      const send = BroadcastChannel.prototype.postMessage
      BroadcastChannel.prototype.postMessage = function (value: unknown) {
        if (value && typeof value === 'object' && 'type' in value && value.type === 'ink') return
        return send.call(this, value)
      }
    })
  }
  await context.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname
    return ['localhost', '127.0.0.1'].includes(host) ? route.continue() : route.abort()
  })
  await page.goto(`/login?next=/ucat/sessions/${session}`)
  await page.getByLabel('Email').fill('john.doe@altitutor.test')
  await page.getByPlaceholder('Enter your password').fill('test-password')
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page).toHaveURL(new RegExp(`/ucat/sessions/${session}$`), { timeout: 60_000 })
  const wait = page.waitForEvent('popup')
  await expect(page.getByRole('button', { name: 'Open cast window' })).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Open cast window' }).click()
  const display = await wait
  await display.setViewportSize({ width: 1280, height: 800 })
  const first = await display.waitForResponse((response) => response.url().includes('/cast/source?') && response.status() === 200)
  const source: unknown = await first.json()
  expect(source).toMatchObject({ sourceKind: 'trainer' })
  expect(JSON.stringify(source)).not.toMatch(/"answer"|explanation|correctAnswer/i)
  const canvas = display.getByLabel('Presented content')
  await expect(canvas).toBeVisible()
  const region = page.locator('svg[aria-label="Prompt ink"]')
  const surface = page.locator('svg[aria-label="Question ink"]')
  await expect(region).toBeVisible()
  await page.getByRole('group', { name: 'Pencil tools' }).getByRole('button', { name: 'Pen', exact: true }).click()
  await region.scrollIntoViewIfNeeded()
  const bounds = await region.boundingBox()
  if (!bounds) throw new Error('Missing trainer ink bounds')
  const blue = () => canvas.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext('2d')
    if (!context) throw new Error('Missing display context')
    const pixels = context.getImageData(0, 0, element.width, element.height).data
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 37 && pixels[i + 1] === 99 && pixels[i + 2] === 235) count++
    return count
  })
  const before = await blue()
  const pointer = await context.newCDPSession(page)
  const x = bounds.x + bounds.width * 0.3, y = bounds.y + bounds.height * 0.5
  const end = x + Math.min(60, bounds.width * 0.3)
  await pointer.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: end, y: y + 5, button: 'left', buttons: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: end, y: y + 5, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' })
  await expect(surface.locator('[data-ink-tool="pen"]')).toHaveCount(1)
  await expect.poll(blue).toBeGreaterThan(before)
  if (process.env.PRIVATE_EVIDENCE && info.repeatEachIndex === 0) {
    await page.screenshot({ path: resolve(process.env.PRIVATE_EVIDENCE, 'trainer-ink-final-tutor.png'), animations: 'disabled' })
    await display.screenshot({ path: resolve(process.env.PRIVATE_EVIDENCE, 'trainer-ink-final-display.png'), animations: 'disabled' })
  }
  await page.getByRole('button', { name: 'Next', exact: true }).last().click()
  await expect(page.getByText('Question 2 of 3')).toBeVisible()
  await expect.poll(blue).toBe(0)
  await page.getByRole('button', { name: 'Previous', exact: true }).last().click()
  await expect(page.getByText('Question 1 of 3')).toBeVisible()
  await expect(surface.locator('[data-ink-tool="pen"]')).toHaveCount(1)
  await expect.poll(blue).toBeGreaterThan(0)
  await display.route('**/cast/source?*', (route) => route.fulfill({ status: 403, body: 'Denied' }))
  await expect(display.getByRole('status')).toContainText('unavailable', { timeout: 15_000, ignoreCase: true })
  await expect(canvas).toHaveCount(0)
  await expect(page.getByRole('alert').filter({ hasText: 'Cast unavailable' })).toBeVisible()
  await expect(surface.locator('[data-ink-tool="pen"]')).toHaveCount(1)
  await expect(page.getByRole('group', { name: 'Pencil tools' })).toContainText('Local only')
})

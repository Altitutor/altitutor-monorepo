import { expect, test } from '@playwright/test'

test('DEV-598: embedded Learning module questions keep local Pencil marks off explanations', async ({ page }) => {
  const session = process.env.TUTOR_E2E_LIVE_MODULE_SESSION_ID
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1' || !session, 'Requires an owned started Learning module session')
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    return route.continue()
  })
  await page.goto(`/login?next=/ucat/sessions/${session}`)
  await page.getByLabel('Email').fill('john.doe@altitutor.test')
  await page.getByPlaceholder('Enter your password').fill('test-password')
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page).toHaveURL(new RegExp(`/ucat/sessions/${session}$`), { timeout: 60_000 })
  const question = page.getByRole('button', { name: /^(Show|Hide) answers$/ }).first().locator('../..')
  const toolbar = question.getByRole('group', { name: 'Pencil tools' })
  await expect(toolbar).toBeVisible({ timeout: 60_000 })
  await toolbar.scrollIntoViewIfNeeded()
  const region = question.locator('svg[aria-label="Stem ink"]')
  const bounds = await region.boundingBox()
  if (!bounds) throw new Error('The embedded question stem has no visible bounds')
  await toolbar.getByRole('button', { name: 'Pen', exact: true }).click()
  const pointer = await page.context().newCDPSession(page)
  const x = bounds.x + 30
  const y = bounds.y + bounds.height / 2
  await pointer.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 100, y: y + 20, button: 'left', buttons: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 100, y: y + 20, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' })
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveCount(1)
  await question.getByRole('button', { name: 'Show answers' }).click()
  await expect(toolbar).toHaveCount(0)
  await expect(question.locator('svg[aria-label$="ink"]')).toHaveCount(0)
  await question.getByRole('button', { name: 'Hide answers' }).click()
  await expect(toolbar).toBeVisible()
  await expect(question.locator('svg[aria-label="Stem ink"]').locator('polyline[data-ink-tool="pen"]')).toHaveCount(1)
})

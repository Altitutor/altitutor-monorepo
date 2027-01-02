import { expect, test } from '@playwright/test'

test('DEV-598: live trainer Pencil marks stay with their question', async ({ page }) => {
  const session = process.env.TUTOR_E2E_LIVE_TRAINER_SESSION_ID
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1' || !session, 'Requires an owned started skill trainer session')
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
  await expect(page.getByText('Question 1 of 3', { exact: true })).toBeVisible({ timeout: 60_000 })
  const toolbar = page.getByRole('group', { name: 'Pencil tools' })
  await expect(toolbar).toBeVisible()
  const region = page.locator('svg[aria-label="Question ink"]')
  await toolbar.getByRole('button', { name: 'Pen', exact: true }).click()
  await region.scrollIntoViewIfNeeded()
  const bounds = await region.boundingBox()
  if (!bounds) throw new Error('The trainer question has no visible ink bounds')
  const pointer = await page.context().newCDPSession(page)
  const x = bounds.x + 40
  const y = bounds.y + bounds.height / 2
  await pointer.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 100, y: y + 20, button: 'left', buttons: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 100, y: y + 20, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' })
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByText('Question 2 of 3', { exact: true })).toBeVisible()
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(page.getByText('Question 1 of 3', { exact: true })).toBeVisible()
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveCount(1)
})

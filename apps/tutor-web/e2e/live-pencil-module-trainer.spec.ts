import { expect, test } from '@playwright/test'

test('DEV-598: an embedded trainer keeps local Pencil marks on its current question', async ({ page }) => {
  const session = process.env.TUTOR_E2E_LIVE_MODULE_SESSION_ID
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1' || !session, 'Requires an owned started Learning module with an embedded trainer')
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
  const trainer = page.getByText(/^Question [12] of 2$/).locator('..')
  await expect(trainer).toBeVisible({ timeout: 60_000 })
  const toolbar = trainer.getByRole('group', { name: 'Pencil tools' })
  await toolbar.scrollIntoViewIfNeeded()
  await expect(toolbar).toBeVisible()
  await expect(trainer.getByText(/The hospital opened a new wing|The curator restored the painting/)).toBeInViewport()
  const region = trainer.locator('svg[aria-label="Question ink"]')
  const bounds = await region.boundingBox()
  if (!bounds) throw new Error('The embedded trainer question has no visible ink bounds')
  await toolbar.getByRole('button', { name: 'Pen', exact: true }).click()
  const pointer = await page.context().newCDPSession(page)
  const x = bounds.x + 30
  const y = bounds.y + bounds.height / 2
  await pointer.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 60, y: y + 20, button: 'left', buttons: 1, pointerType: 'pen' })
  await pointer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 60, y: y + 20, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' })
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveCount(1)
  await trainer.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByText('Question 2 of 2', { exact: true })).toBeVisible()
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveCount(0)
})

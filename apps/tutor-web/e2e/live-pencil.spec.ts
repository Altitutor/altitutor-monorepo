import { expect, test } from '@playwright/test'

test('DEV-598: a tutor can annotate only the current question with Pencil tools', async ({ page }) => {
  const session = process.env.TUTOR_E2E_LIVE_SESSION_ID
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1' || !session, 'Requires an owned started UCAT session')
  let releaseJoin = () => {}
  const joinGate = new Promise<void>((resolve) => { releaseJoin = resolve })
  let joinReceived = () => {}
  const joined = new Promise<void>((resolve) => { joinReceived = resolve })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    if (url.pathname === `/api/ucat/live-sessions/${session}/presence` && route.request().postDataJSON()?.action === 'enter') {
      const response = await route.fetch()
      joinReceived()
      await joinGate
      return route.fulfill({ response })
    }
    return route.continue()
  })
  await page.goto(`/login?next=/ucat/sessions/${session}`)
  await page.getByLabel('Email').fill('john.doe@altitutor.test')
  await page.getByPlaceholder('Enter your password').fill('test-password')
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page).toHaveURL(new RegExp(`/ucat/sessions/${session}$`), { timeout: 60_000 })
  await joined
  releaseJoin()
  const toolbar = page.getByRole('group', { name: 'Pencil tools' })
  await expect(toolbar).toBeVisible({ timeout: 10_000 })
  const toolbarBounds = await toolbar.boundingBox()
  const optionBounds = await page.getByText('Option 4', { exact: true }).boundingBox()
  const greenBounds = await toolbar.getByRole('button', { name: 'Green ink' }).boundingBox()
  if (!toolbarBounds || !optionBounds || !greenBounds) throw new Error('The question or Pencil toolbar has no visible bounds')
  expect(toolbarBounds.y).toBeGreaterThanOrEqual(optionBounds.y + optionBounds.height)
  expect(greenBounds.x + greenBounds.width).toBeLessThanOrEqual(toolbarBounds.x + toolbarBounds.width)
  await expect(page.getByText('Answers', { exact: true }).locator('..').locator('svg[aria-label$="ink"]')).toHaveCount(0)
  const region = page.locator('svg[aria-label="Stem ink"]')
  await expect(region).toBeVisible()
  const bounds = await region.boundingBox()
  if (!bounds) throw new Error('The stem ink region has no visible bounds')
  const x = bounds.x + 30
  const y = bounds.y + 55
  const pointer = await page.context().newCDPSession(page)
  const press = (px: number, py: number) => pointer.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' })
  const move = (px: number, py: number) => pointer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button: 'left', buttons: 1, pointerType: 'pen' })
  const release = (px: number, py: number) => pointer.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' })
  await toolbar.getByRole('button', { name: 'Pen', exact: true }).click()
  await press(x, y); await move(x + 100, y + 20); await release(x + 100, y + 20)
  await expect(region.locator('polyline[data-ink-tool="pen"]')).toHaveAttribute('points', /\S+ \S+/)
  await toolbar.getByRole('button', { name: 'Eraser' }).click()
  await press(x + 50, y + 10); await release(x + 50, y + 10)
  await expect(region.locator('[data-ink-tool="pen"]')).toHaveCount(0)
  await toolbar.getByRole('button', { name: 'Highlighter' }).click()
  await toolbar.getByRole('button', { name: 'Rose ink' }).click()
  await press(x, y + 40); await move(x + 80, y + 40); await release(x + 80, y + 40)
  await expect(region.locator('polyline[data-ink-tool="highlighter"]')).toHaveAttribute('stroke', '#e11d48')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.locator('svg[aria-label="Stem ink"] [data-ink-tool="highlighter"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(page.locator('svg[aria-label="Stem ink"] [data-ink-tool="highlighter"]')).toHaveCount(1)
  for (const [label, kind] of [['Laser dot', 'laser-dot'], ['Laser trail', 'laser-trail']] as const) {
    await toolbar.getByRole('button', { name: label }).click()
    await press(x, y + 80); await move(x + 20, y + 80)
    await expect(region.locator(`${kind === 'laser-dot' ? 'circle' : 'polyline'}[data-ink-tool="${kind}"]`)).toHaveCount(1)
    await release(x + 20, y + 80)
    await expect(region.locator(`[data-ink-tool="${kind}"]`)).toHaveCount(0)
  }
})

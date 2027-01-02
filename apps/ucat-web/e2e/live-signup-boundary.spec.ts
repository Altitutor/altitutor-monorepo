import { expect, test } from '@playwright/test'

const session = '50000000-0000-0000-0000-000000000005'
const phase = process.env.E2E_SIGNUP_PHASE
const owned = process.env.E2E_OWNED_DATABASE === '1'

test.beforeEach(async ({ page }) => {
  test.skip(!owned || !phase, 'Requires the owned signup phase launcher')
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    return route.continue()
  })
})

test('DEV-598 signup gate: existing student enters the assigned live set', async ({ page }) => {
  test.skip(phase !== 'login', 'Different signup phase')
  await page.goto(`/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await page.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 })
  await page.getByLabel('Email address').fill('alice.williams@student.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start set', exact: true })).toBeVisible({ timeout: 90_000 })
  const path = process.env.E2E_SIGNUP_STATE
  if (!path) throw new Error('Private signup state path required')
  await page.context().storageState({ path })
})

test('DEV-598 signup gate: incomplete signup denies live access and returns after completion', async ({ page }) => {
  test.skip(phase !== 'incomplete', 'Different signup phase')
  const block = process.env.E2E_SIGNUP_BLOCK
  if (!block) throw new Error('Owned signup block required')
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  const statuses = await page.evaluate(async ({ id, blockId }) => {
    const base = `/api/ucat/live-sessions/${id}`
    const fetchStatus = async (path: string, method = 'GET', body?: object) => (await fetch(`${base}/${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })).status
    return { join: await fetchStatus('join', 'POST'), state: await fetchStatus('state'), callMode: await fetchStatus('call'), callTicket: await fetchStatus('call', 'POST'), trainer: await fetchStatus('trainer-attempt', 'POST', { command: 'start', blockId }), moduleFile: await fetchStatus(`module-file?blockId=${blockId}&moduleBlockId=${blockId}`), cast: await fetchStatus('cast?generation=1') }
  }, { id: session, blockId: block })
  expect(statuses).toEqual({ join: 403, state: 403, callMode: 403, callTicket: 403, trainer: 403, moduleFile: 403, cast: 403 })
  console.info('Incomplete signup API statuses:', JSON.stringify(statuses))
  const spoofed = await page.request.get(`/sessions/${session}/live`, { headers: { 'x-ucat-signup-return': '//evil.example' }, maxRedirects: 0 })
  expect(spoofed.headers().location).toBe(`/signup/complete?redirect=%2Fsessions%2F${session}%2Flive`)
  await page.goto(`/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(new RegExp(`/signup/complete\\?redirect=%2Fsessions%2F${session}%2Flive`), { timeout: 90_000 })
  await page.getByRole('heading', { name: 'Choose how to continue' }).waitFor({ timeout: 90_000 })
  if (process.env.E2E_EVIDENCE_SCREENSHOT) await page.screenshot({ path: process.env.E2E_EVIDENCE_SCREENSHOT, animations: 'disabled' })
  await page.getByRole('button', { name: 'Continue with Free' }).click({ timeout: 90_000 })
  await page.getByRole('button', { name: /Already practicing/ }).click({ timeout: 90_000 })
  await page.getByRole('button', { name: /Start 2 .* questions/ }).click({ timeout: 90_000 })
  await page.getByRole('button', { name: 'Skip sample questions' }).click({ timeout: 90_000 })
  await expect(page).toHaveURL(new RegExp(`/sessions/${session}/live`), { timeout: 90_000 })
  await expect(page.getByRole('button', { name: 'Start set', exact: true })).toBeVisible({ timeout: 90_000 })
})

test('DEV-598 signup gate: returning signup resumes the assigned live room', async ({ page }) => {
  test.skip(phase !== 'returning', 'Different signup phase')
  await page.goto(`/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(new RegExp(`/signup/complete\\?redirect=%2Fsessions%2F${session}%2Flive`), { timeout: 90_000 })
  await page.getByRole('button', { name: 'Continue with Free' }).click({ timeout: 90_000 })
  await expect(page).toHaveURL(new RegExp(`/sessions/${session}/live`), { timeout: 90_000 })
  await expect(page.getByRole('button', { name: 'Start set', exact: true })).toBeVisible({ timeout: 90_000 })
})

test('DEV-598 signup gate: removed student cannot rejoin', async ({ page }) => {
  test.skip(phase !== 'removed', 'Different signup phase')
  const status = (await page.request.post(`/api/ucat/live-sessions/${session}/presence`, { data: { action: 'version' } })).status()
  expect(status).toBe(403)
  console.info('Removed student join status:', status)
})

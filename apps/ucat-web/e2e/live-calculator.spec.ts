import { expect, test, type Page } from '@playwright/test'

const session = '50000000-0000-0000-0000-000000000005'
const phase = process.env.E2E_CALCULATOR_PHASE

test('DEV-598: live set and mock calculators follow self-study question eligibility', async ({ page }) => {
  test.skip(process.env.E2E_OWNED_DATABASE !== '1', 'Requires the owned calculator fixture launcher')
  if (!phase) throw new Error('A calculator browser phase is required')
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    return route.continue()
  })
  await page.goto(`/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await page.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 })
  await page.getByLabel('Email address').fill('alice.williams@student.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()

  if (phase === 'set-save') {
    await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
    await saveAnswer(page, 'set')
  } else if (phase === 'set-exercise' || phase === 'mock-exercise') {
    await exercise(page)
  } else if (phase === 'set-complete') {
    await expect(page.getByRole('heading', { name: 'Set complete' })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveCount(0)
  } else if (phase === 'vr-set') {
    await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
    await page.getByRole('radio').first().waitFor({ timeout: 60_000 })
    await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toBeVisible()
  } else if (phase === 'mock-start') {
    const started = page.waitForResponse((response) => response.url().includes('/start-mock') && response.ok())
    await page.getByRole('button', { name: 'Start mock', exact: true }).click({ timeout: 90_000 })
    await started
    await expect(page.getByRole('heading', { name: 'Instructions' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveCount(0)
  } else if (phase === 'mock-save') {
    await saveAnswer(page, 'mock')
  } else if (phase === 'mock-complete') {
    await expect(page.getByRole('heading', { name: 'Mock complete' })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveCount(0)
  } else {
    throw new Error(`Unknown calculator browser phase: ${phase}`)
  }
})

async function saveAnswer(page: Page, mode: 'set' | 'mock') {
  await page.getByRole('radio').first().waitFor({ timeout: 90_000 })
  const response = page.waitForResponse((result) => result.url().includes(mode === 'set' ? '/save-choice' : '/mock-response') && result.ok())
  await page.getByRole('radio').first().check()
  await response
}

async function exercise(page: Page) {
  const radio = page.getByRole('radio').first()
  await expect(radio).toBeChecked({ timeout: 90_000 })
  const header = page.locator('[data-ucat-shell-root] header').first()
  const initial = await header.innerText()
  await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toBeVisible({ timeout: 5000 })
  await page.getByRole('button', { name: 'Calculator', exact: true }).click()
  const panel = page.locator('[data-tour="question-engine-calculator-panel"]')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: '7', exact: true }).click()
  await panel.getByRole('button', { name: '+', exact: true }).click()
  await panel.getByRole('button', { name: '8', exact: true }).click()
  await panel.getByRole('button', { name: '=', exact: true }).click()
  await expect(panel.getByText('15.', { exact: true })).toBeVisible()
  await expect.poll(() => header.innerText(), { timeout: 5000 }).not.toBe(initial)
  await expect(radio).toBeChecked()
  await page.locator('[data-tour="question-engine-calculator-close"]').click()
  await expect(panel).toHaveCount(0)
  await page.keyboard.press('Alt+c')
  await expect(panel).toBeVisible()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(radio).toBeChecked()
}

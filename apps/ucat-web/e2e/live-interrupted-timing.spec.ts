import { expect, test, type Page } from '@playwright/test'

const session = '50000000-0000-0000-0000-000000000005'
const phase = process.env.E2E_TIMING_PHASE

test('DEV-598: inactive expiry remains partial while active expiry completes once', async ({ page }) => {
  test.skip(process.env.E2E_OWNED_DATABASE !== '1', 'Requires the owned interrupted-timing fixture launcher')
  if (!phase) throw new Error('An interrupted-timing browser phase is required')
  const blocks = process.env.E2E_TIMING_BLOCKS?.split(',') ?? []
  if (blocks.length !== 4) throw new Error('Four owned timing blocks are required')
  let setFinishes = 0
  let mockFinishes = 0
  page.on('request', (request) => { const pathname = new URL(request.url()).pathname; if (pathname.endsWith('/finish-set')) setFinishes++; if (pathname.endsWith('/mock-finish')) mockFinishes++ })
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
    await startSet(page)
    await saveAnswer(page, 'set')
  } else if (phase === 'set-interrupted') {
    await expect(page.getByRole('heading', { name: 'Set interrupted' })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText('Your partial work is saved for Session review after the session ends.')).toBeVisible()
    await waitForStatePolls(page)
    expect(setFinishes).toBe(0)
    const refused = await page.evaluate(async ({ sessionId, block }) => (await fetch(`/api/ucat/live-sessions/${sessionId}/finish-set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ blockId: block }) })).status, { sessionId: session, block: blocks[0] })
    expect(refused).toBe(409)
  } else if (phase === 'set-start') {
    await startSet(page)
    await page.getByRole('radio').first().waitFor({ timeout: 60_000 })
    const progress = await page.request.get('/api/ucat/progress/attempts?source=set&pageSize=50')
    expect(progress.ok()).toBe(true)
    const { attempts } = await progress.json()
    expect(attempts).toEqual(expect.arrayContaining([expect.objectContaining({
      liveSessionId: session,
      reviewAvailable: false,
      partialSession: expect.objectContaining({ answeredCount: 1 }),
    })]))
  } else if (phase === 'set-complete') {
    await expect(page.getByRole('heading', { name: 'Set complete' })).toBeVisible({ timeout: 90_000 })
    await waitForStatePolls(page)
    expect(setFinishes).toBe(1)
  } else if (phase === 'mock-start') {
    const started = page.waitForResponse((response) => response.url().includes('/start-mock') && response.ok())
    await page.getByRole('button', { name: 'Start mock', exact: true }).click({ timeout: 90_000 })
    await started
  } else if (phase === 'mock-save') {
    await saveAnswer(page, 'mock')
  } else if (phase === 'mock-interrupted') {
    await expect(page.getByRole('heading', { name: 'Mock interrupted' })).toBeVisible({ timeout: 90_000 })
    await waitForStatePolls(page)
    expect(mockFinishes).toBe(0)
  } else if (phase === 'mock-complete') {
    await expect(page.getByRole('heading', { name: 'Mock complete' })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText(/^Score:/)).toBeVisible({ timeout: 90_000 })
    await waitForStatePolls(page)
    expect(mockFinishes).toBe(1)
  } else if (phase === 'review') {
    await expect(page.getByRole('heading', { name: 'Session review' })).toBeVisible({ timeout: 90_000 })
    const review = await page.evaluate(async (id) => { const response = await fetch(`/api/ucat/live-sessions/${id}/review`); return response.json() }, session)
    expect(review).toEqual(expect.arrayContaining([expect.objectContaining({ block_id: blocks[0], completed: false, answered: 1 }), expect.objectContaining({ block_id: blocks[2], completed: false, answered: 1 })]))

    const progress = await page.request.get('/api/ucat/progress/attempts?source=all&pageSize=50')
    expect(progress.ok()).toBe(true)
    const { attempts } = await progress.json() as {
      attempts: Array<{ id: string; source: string; liveSessionId?: string; partialSession?: { answeredCount: number }; scaledScore?: number | null }>
    }
    const partial = attempts.filter((attempt) => attempt.liveSessionId === session && attempt.partialSession)
    expect(partial).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'set', partialSession: expect.objectContaining({ answeredCount: 1 }), scaledScore: null }),
      expect.objectContaining({ source: 'mock', partialSession: expect.objectContaining({ answeredCount: 1 }), scaledScore: null }),
    ]))
    const setAttempt = partial.find((attempt) => attempt.source === 'set')
    if (!setAttempt) throw new Error('The interrupted set is missing from Progress')
    await page.goto(`/progress/session-attempts/${setAttempt.id}`)
    await expect(page.getByText('Partial', { exact: true })).toBeVisible()
    await page.getByText('Review answers', { exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Question 1' })).toBeVisible()
  } else throw new Error(`Unknown interrupted-timing browser phase: ${phase}`)
})

async function startSet(page: Page) {
  await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
}

async function saveAnswer(page: Page, mode: 'set' | 'mock') {
  const saved = page.waitForResponse((response) => response.url().includes(mode === 'set' ? '/save-choice' : '/mock-response') && response.ok())
  await page.getByRole('radio').first().check({ timeout: 90_000 })
  await saved
}

async function waitForStatePolls(page: Page) {
  for (let n = 0; n < 2; n++) await page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/state') && response.ok(), { timeout: 20_000 })
}

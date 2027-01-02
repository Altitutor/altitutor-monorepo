import { expect, test, type Browser, type Page } from '@playwright/test'

// DEV-598: a warning belongs to the current block and revision that were checked.
test('a co-tutor move invalidates an unfinished-work confirmation', async ({ browser, baseURL }) => {
  const session = process.env.TUTOR_E2E_LIVE_SESSION_ID
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1' || !session, 'Requires an owned started UCAT session with three questions, two assigned tutors and a present student')

  const openTutor = async (browser: Browser, email: string): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
      if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
      return route.continue()
    })
    const page = await context.newPage()
    await page.goto(`${baseURL}/login?next=/ucat/sessions/${session}`)
    await page.getByLabel('Email').fill(email)
    await page.getByPlaceholder('Enter your password').fill('test-password')
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page.getByLabel('Current block')).toBeVisible({ timeout: 60_000 })
    return page
  }

  const first = await openTutor(browser, 'john.doe@altitutor.test')
  const second = await openTutor(browser, 'michael.brown@altitutor.test')
  const blocks = first.getByLabel('Session blocks').locator('li')
  await blocks.nth(2).getByRole('button', { name: 'Row actions' }).click()
  await first.getByRole('menuitem', { name: 'Go to block' }).click()
  await expect(first.getByRole('alertdialog')).toContainText('Students are still working')

  await second.getByRole('button', { name: 'Next block' }).click()
  await expect(second.getByRole('alertdialog')).toContainText('Students are still working')
  await second.getByRole('alertdialog').getByRole('button', { name: 'Move anyway' }).click()
  await expect(blocks.nth(1)).toContainText('Current', { timeout: 30_000 })

  const sent: string[] = []
  first.on('request', (request) => { if (request.url().endsWith(`/live-sessions/${session}/move`)) sent.push(request.url()) })
  await first.getByRole('alertdialog').getByRole('button', { name: 'Move anyway' }).click()
  await expect(first.getByRole('alert').filter({ hasText: 'The session changed.' })).toContainText('Check student progress again before moving.')
  expect(sent).toHaveLength(0)
  await expect(blocks.nth(1)).toContainText('Current')

  await first.getByRole('button', { name: 'Next block' }).click()
  await expect(first.getByRole('alertdialog')).toContainText('Students are still working')
  await first.getByRole('alertdialog').getByRole('button', { name: 'Move anyway' }).click()
  await expect(blocks.nth(2)).toContainText('Current', { timeout: 30_000 })
  expect(sent).toHaveLength(1)
  await first.context().close()
  await second.context().close()
})

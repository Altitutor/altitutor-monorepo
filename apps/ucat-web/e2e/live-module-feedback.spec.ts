import { expect, test } from '@playwright/test'

test('DEV-598: live module feedback is score-only without changing tutor or self-study answers', async ({ browser }) => {
  const session = process.env.E2E_LIVE_MODULE_SESSION_ID
  const block = process.env.E2E_LIVE_MODULE_BLOCK_ID
  const questionBlock = process.env.E2E_LIVE_MODULE_QUESTION_BLOCK_ID
  const solutionBlock = process.env.E2E_LIVE_MODULE_SOLUTION_BLOCK_ID
  const lesson = process.env.E2E_LIVE_MODULE_LESSON_ID
  const studentOrigin = process.env.E2E_UCAT_ORIGIN
  const tutorOrigin = process.env.E2E_TUTOR_ORIGIN
  test.skip(process.env.E2E_OWNED_DATABASE !== '1' || !session || !block || !questionBlock || !solutionBlock || !lesson || !studentOrigin || !tutorOrigin, 'Requires an owned completed live module question and seeded tutor and student')

  const studentContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'accept-encoding': 'identity' } })
  const tutorContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'accept-encoding': 'identity' } })
  for (const context of [studentContext, tutorContext]) await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    return route.continue()
  })
  const student = await studentContext.newPage()
  await student.goto(`${studentOrigin}/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await student.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 })
  await student.getByLabel('Email address').fill('alice.williams@student.test')
  await student.getByLabel('Password').fill('test-password')
  await student.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(student).toHaveURL(new RegExp(`/sessions/${session}/live$`), { timeout: 90_000 })
  await expect(student.getByRole('heading', { name: 'Questions complete' })).toBeVisible({ timeout: 90_000 })
  await expect(student.getByText('Score: 1 / 1', { exact: true })).toBeVisible()
  await expect(student.getByText('Review answers', { exact: true })).toHaveCount(0)
  await expect(student.getByText('Wait for tutor to advance session.', { exact: true })).toBeVisible()
  await expect(student.getByText('Worked solutions are unavailable during the live session.')).toHaveCount(0)
  const responses = await student.evaluate(async ({ session, block, questionBlock }) => {
    const query = new URLSearchParams({ blockId: block!, moduleBlockId: questionBlock! })
    const feedback = await fetch(`/api/ucat/live-sessions/${session}/module-questions-feedback?${query}`)
    const content = await fetch(`/api/ucat/live-sessions/${session}/module-content?${new URLSearchParams({ blockId: block! })}`)
    const questions = await fetch(`/api/ucat/live-sessions/${session}/module-questions-content?${query}`)
    const state = await fetch(`/api/ucat/live-sessions/${session}/module-question-state?${query}`)
    const attempt = await state.json()
    const progressReview = await fetch(`/api/ucat/progress/practice-sessions/${attempt.id}`)
    return { statuses: [feedback.status, content.status, questions.status, state.status], progressStatus: progressReview.status, feedback: await feedback.json(), content: await content.json(), questions: await questions.json() }
  }, { session, block, questionBlock })
  expect(responses.statuses).toEqual([200, 200, 200, 200])
  expect(responses.progressStatus).toBe(404)
  expect(responses.feedback).toEqual({ score_points: 1, total_points: 1 })
  expect(responses.content.blocks.find((item: { id: string }) => item.id === solutionBlock).content).toBeNull()
  expect(JSON.stringify(responses.questions)).not.toMatch(/answerKeyValue|answer_key_value|answerExplanation|answer_explanation/)

  const tutor = await tutorContext.newPage()
  await tutor.goto(`${tutorOrigin}/login?next=/ucat/sessions/${session}`)
  await tutor.getByLabel('Email').fill('john.doe@altitutor.test')
  await tutor.getByPlaceholder('Enter your password').fill('test-password')
  await tutor.getByRole('button', { name: 'Sign In' }).click()
  await tutor.getByRole('button', { name: 'Show answers' }).first().click({ timeout: 90_000 })
  await expect(tutor.getByRole('region', { name: 'Answers' })).toContainText('Correct: Option 1')

  await student.goto(`${studentOrigin}/learn/${lesson}`)
  const activate = student.getByRole('button', { name: /^(Start|Review|Continue) question stem$/ }).first()
  await activate.click({ timeout: 90_000 })
  const reset = student.getByRole('button', { name: 'Reset', exact: true }).first()
  if (await student.getByRole('button', { name: 'Submit', exact: true }).count() === 0) await reset.click()
  await student.getByRole('radio').first().check({ timeout: 60_000 })
  await student.getByRole('button', { name: 'Submit', exact: true }).click()
  await expect(student.getByText('Correct', { exact: true })).toBeVisible()
  await expect(student.getByText('Worked solution: the conclusion follows from the evidence.', { exact: true })).toBeVisible()
  await studentContext.close()
  await tutorContext.close()
})

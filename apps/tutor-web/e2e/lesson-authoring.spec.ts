import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'

test('DEV-598: a tutor can reorder, rehearse and reopen a reusable Lesson without starting teaching', async ({ page }) => {
  test.skip(process.env.TUTOR_E2E_OWNED_DATABASE !== '1', 'Requires an explicitly owned disposable database')
  const url = process.env.TUTOR_E2E_SUPABASE_URL
  const serviceKey = process.env.TUTOR_E2E_SERVICE_ROLE_KEY
  if (!url || !serviceKey || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
    throw new Error('Lesson authoring requires the owned disposable TutorWeb test database')
  }
  const db = createClient(url, serviceKey, { auth: { persistSession: false } })
  const staffId = '00000000-0000-0000-0000-000000000010'
  const { data: subject, error: subjectError } = await db.from('subjects').select('id').eq('name', 'UCAT').single()
  if (subjectError) throw subjectError
  const { data: existing, error: existingError } = await db.from('staff_subjects').select('staff_id').eq('staff_id', staffId).eq('subject_id', subject.id)
  if (existingError) throw existingError
  const addedRole = existing.length === 0
  if (addedRole) {
    const { error } = await db.from('staff_subjects').insert({ staff_id: staffId, subject_id: subject.id })
    if (error) throw error
  }
  const name = `Rehearsal workshop ${randomUUID()}`
  const teachingRequests: string[] = []
  await page.route('**/*', (route) => ['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/ucat/live-sessions/') || path.includes('/attempt')) teachingRequests.push(path)
  })
  try {
    await page.goto('/login?next=/ucat/lessons')
    await page.getByLabel('Email').fill('john.doe@altitutor.test')
    await page.getByPlaceholder('Enter your password').fill('test-password')
    await page.getByRole('button', { name: 'Sign In' }).click()
    await expect(page).toHaveURL(/\/ucat\/lessons$/, { timeout: 60_000 })
    await page.getByRole('button', { name: 'Add Lesson' }).click()
    await page.getByLabel('Lesson name').fill(name)
    const picker = page.getByRole('complementary', { name: 'Add lesson resources' })
    await picker.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByPlaceholder('Search resources')
    for (const setName of ['Verbal Reasoning Full Set 1', 'Verbal Reasoning Full Set 2']) {
      await search.fill(setName)
      if (setName === 'Verbal Reasoning Full Set 1') await search.press('Escape')
      await picker.getByRole('row').filter({ has: page.getByRole('cell', { name: setName, exact: true }) }).getByRole('button', { name: 'Row actions' }).click()
      await page.getByRole('menuitem', { name: 'Add', exact: true }).click()
    }
    await page.getByRole('button', { name: 'Move down' }).click()
    await page.getByRole('tab', { name: 'View', exact: true }).click()
    await expect(page.getByText('Rehearsal only')).toBeVisible()
    await expect(page.getByText('1 of 2 · Verbal Reasoning Full Set 2')).toBeVisible()
    await expect(page.getByText('Question 1 of 44', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Next block' }).click()
    await expect(page.getByText('2 of 2 · Verbal Reasoning Full Set 1')).toBeVisible()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const row = page.getByRole('row', { name: new RegExp(name) })
    await expect(row).toBeVisible()
    await row.getByRole('button').click()
    await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
    const editor = page.getByRole('dialog', { name: 'Edit lesson' })
    const content = editor.getByRole('region', { name: 'Lesson content' })
    await expect(content).toContainText('Verbal Reasoning Full Set 2')
    const text = await content.innerText()
    expect(text.indexOf('Verbal Reasoning Full Set 2')).toBeLessThan(text.indexOf('Verbal Reasoning Full Set 1'))
    expect(teachingRequests).toEqual([])
  } finally {
    const { error } = await db.from('ucat_live_lessons').delete().eq('name', name)
    if (error) throw error
    if (addedRole) {
      const { error: cleanupError } = await db.from('staff_subjects').delete().eq('staff_id', staffId).eq('subject_id', subject.id)
      if (cleanupError) throw cleanupError
    }
  }
})

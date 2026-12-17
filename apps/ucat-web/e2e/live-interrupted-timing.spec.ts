import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

test('DEV-598: inactive expiry remains partial while active expiry completes once', async ({ page }) => {
  test.skip(process.env.E2E_OWNED_DATABASE !== '1', 'Requires an owned isolated development database')
  const repository = resolve(process.cwd())
  const status = JSON.parse(execFileSync('python3', ['scripts/worktree_dev.py', 'status'], { cwd: repository, encoding: 'utf8' })) as { phase: string; runtime: string; api_url: string; apps: { 'ucat-web': string } }
  const environment = JSON.parse(readFileSync(resolve(status.runtime, 'environment.json'), 'utf8')) as { DATABASE_URL: string; NEXT_PUBLIC_SUPABASE_URL: string }
  if (status.phase !== 'ready' || environment.DATABASE_URL !== process.env.DATABASE_URL || environment.NEXT_PUBLIC_SUPABASE_URL !== status.api_url || process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST !== resolve(status.runtime, 'ownership.json')) throw new Error('Verified isolated development database required')
  const database = new URL(environment.DATABASE_URL)
  if (!['127.0.0.1', 'localhost'].includes(database.hostname)) throw new Error('Loopback database required')
  const pgEnv: NodeJS.ProcessEnv = { ...process.env, PGHOST: database.hostname, PGPORT: database.port, PGDATABASE: database.pathname.slice(1), PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) }
  delete pgEnv.PGHOSTADDR; delete pgEnv.PGSERVICE; delete pgEnv.PGSERVICEFILE
  const sql = (statement: string) => execFileSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement], { env: pgEnv, encoding: 'utf8' }).trim()
  const session = '50000000-0000-0000-0000-000000000005'
  const tutor = '00000000-0000-0000-0000-000000000010'
  const student = '10000000-0000-0000-0000-000000000001'
  sql(`DELETE FROM public.student_question_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_question_set_attempts WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='${session}'; DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_practice_sessions WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='${session}'; SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',(SELECT id FROM public.question_sets WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),jsonb_build_object('resource_kind','set','resource_id',(SELECT id FROM public.question_sets WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),jsonb_build_object('resource_kind','mock','resource_id',(SELECT id FROM public.ucat_mocks WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),jsonb_build_object('resource_kind','mock','resource_id',(SELECT id FROM public.ucat_mocks WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)))); SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_start('${tutor}','${session}');`)
  const blocks = sql(`SELECT string_agg(id::text,',' ORDER BY position) FROM public.ucat_live_session_blocks WHERE session_id='${session}'`).split(',')
  const move = (block: string) => sql(`SELECT public.ucat_live_move('${tutor}','${session}','${block}',(SELECT revision FROM public.ucat_live_sessions WHERE session_id='${session}'))`)
  let setFinishes = 0
  let mockFinishes = 0
  page.on('request', (request) => { const pathname = new URL(request.url()).pathname; if (pathname.endsWith('/finish-set')) setFinishes++; if (pathname.endsWith('/mock-finish')) mockFinishes++ })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    return route.continue()
  })
  await page.goto(`${status.apps['ucat-web']}/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await page.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 })
  await page.getByLabel('Email address').fill('alice.williams@student.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
  const saved = page.waitForResponse((response) => response.url().includes('/save-choice') && response.ok())
  await page.getByRole('radio').first().check({ timeout: 60_000 })
  await saved
  const partialSet = sql(`SELECT id FROM public.ucat_live_student_set_attempts WHERE session_id='${session}' AND block_id='${blocks[0]}' AND student_id='${student}'`)
  move(blocks[1])
  sql(`UPDATE public.ucat_live_student_set_attempts SET inactive_since=clock_timestamp()-interval '2 minutes',deadline_at=clock_timestamp()-interval '1 minute' WHERE id='${partialSet}'`)
  move(blocks[0])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Set interrupted' })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('Your partial work is saved for Session review after the session ends.')).toBeVisible()
  if (process.env.E2E_TIMING_PICTURES) await page.screenshot({ path: `${process.env.E2E_TIMING_PICTURES}/timing-set-interrupted-after.png`, animations: 'disabled' })
  expect(setFinishes).toBe(0)
  const refused = await page.evaluate(async ({ session, block }) => (await fetch(`/api/ucat/live-sessions/${session}/finish-set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ blockId: block }) })).status, { session, block: blocks[0] })
  expect(refused).toBe(409)
  setFinishes = 0
  move(blocks[1])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
  await page.getByRole('radio').first().waitFor({ timeout: 60_000 })
  sql(`UPDATE public.ucat_live_student_set_attempts SET deadline_at=clock_timestamp()-interval '1 minute' WHERE session_id='${session}' AND block_id='${blocks[1]}' AND student_id='${student}'`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Set complete' })).toBeVisible({ timeout: 90_000 })
  for (let n = 0; n < 2; n++) await page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/state') && response.ok(), { timeout: 20_000 })
  expect(setFinishes).toBe(1)
  move(blocks[2])
  await page.reload({ waitUntil: 'domcontentloaded' })
  const mockStarted = page.waitForResponse((response) => response.url().includes('/start-mock') && response.ok())
  await page.getByRole('button', { name: 'Start mock', exact: true }).click({ timeout: 90_000 })
  await mockStarted
  await page.goto('about:blank')
  sql(`UPDATE public.ucat_live_student_mock_attempts SET current_segment=(SELECT ordinality-1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value,ordinality) WHERE value->>'type'='questions' ORDER BY ordinality LIMIT 1),segment_deadline_at=clock_timestamp()+interval '10 minutes' WHERE session_id='${session}' AND block_id='${blocks[2]}' AND student_id='${student}'`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  const mockSaved = page.waitForResponse((response) => response.url().includes('/mock-response') && response.ok())
  await page.getByRole('radio').first().check({ timeout: 90_000 })
  await mockSaved
  const partialMock = sql(`SELECT id FROM public.ucat_live_student_mock_attempts WHERE session_id='${session}' AND block_id='${blocks[2]}' AND student_id='${student}'`)
  move(blocks[1])
  sql(`UPDATE public.ucat_live_student_mock_attempts SET inactive_since=clock_timestamp()-interval '24 hours',segment_deadline_at=clock_timestamp()-interval '12 hours' WHERE id='${partialMock}'`)
  move(blocks[2])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Mock interrupted' })).toBeVisible({ timeout: 90_000 })
  expect(mockFinishes).toBe(0)
  if (process.env.E2E_TIMING_PICTURES) await page.screenshot({ path: `${process.env.E2E_TIMING_PICTURES}/timing-mock-interrupted-after.png`, animations: 'disabled' })
  move(blocks[3])
  await page.reload({ waitUntil: 'domcontentloaded' })
  const finalMockStarted = page.waitForResponse((response) => response.url().includes('/start-mock') && response.ok())
  await page.getByRole('button', { name: 'Start mock', exact: true }).click({ timeout: 90_000 })
  await finalMockStarted
  await page.goto('about:blank')
  sql(`UPDATE public.ucat_live_student_mock_attempts SET current_segment=jsonb_array_length(segments)-1,segment_deadline_at=clock_timestamp()-interval '1 minute' WHERE session_id='${session}' AND block_id='${blocks[3]}' AND student_id='${student}'`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Mock complete' })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText(/^Score:/)).toBeVisible({ timeout: 90_000 })
  for (let n = 0; n < 2; n++) await page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/state') && response.ok(), { timeout: 20_000 })
  expect(mockFinishes).toBe(1)
  sql(`SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_end('${tutor}','${session}',(SELECT revision FROM public.ucat_live_sessions WHERE session_id='${session}'))`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Session review' })).toBeVisible({ timeout: 90_000 })
  const review = await page.evaluate(async (id) => { const response = await fetch(`/api/ucat/live-sessions/${id}/review`); return response.json() }, session)
  expect(review).toEqual(expect.arrayContaining([expect.objectContaining({ block_id: blocks[0], completed: false, answered: 1 }), expect.objectContaining({ block_id: blocks[2], completed: false, answered: 1 })]))
  expect(sql(`SELECT count(*) FROM public.student_question_set_attempts WHERE id='${partialSet}'`)).toBe('0')
  expect(sql(`SELECT count(*) FROM public.student_ucat_mock_attempts WHERE id='${partialMock}'`)).toBe('0')
})

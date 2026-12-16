import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

test('DEV-598: live set and mock calculators follow self-study question eligibility', async ({ page }) => {
  test.skip(process.env.E2E_OWNED_DATABASE !== '1', 'Requires an owned isolated development database')
  const repository = resolve(process.cwd())
  const status = JSON.parse(execFileSync('python3', ['scripts/worktree_dev.py', 'status'], { cwd: repository, encoding: 'utf8' })) as { phase: string; runtime: string; api_url: string; apps: { 'ucat-web': string } }
  const environment = JSON.parse(readFileSync(resolve(status.runtime, 'environment.json'), 'utf8')) as { DATABASE_URL: string; NEXT_PUBLIC_SUPABASE_URL: string }
  if (status.phase !== 'ready' || environment.DATABASE_URL !== process.env.DATABASE_URL || environment.NEXT_PUBLIC_SUPABASE_URL !== status.api_url || process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST !== resolve(status.runtime, 'ownership.json')) throw new Error('Verified isolated development database required')
  const database = new URL(environment.DATABASE_URL)
  if (!['127.0.0.1', 'localhost'].includes(database.hostname)) throw new Error('Loopback database required')
  const pgEnv = { ...process.env, PGHOST: database.hostname, PGPORT: database.port, PGDATABASE: database.pathname.slice(1), PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) }
  const sql = (statement: string) => execFileSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement], { env: pgEnv, encoding: 'utf8' }).trim()
  const session = '50000000-0000-0000-0000-000000000005'
  const tutor = '00000000-0000-0000-0000-000000000010'
  const student = '10000000-0000-0000-0000-000000000001'
  const set = (section: string) => `(SELECT qs.id FROM public.question_sets qs JOIN public.question_stems_question_sets m ON m.question_set_id=qs.id JOIN public.question_stems st ON st.id=m.question_stem_id JOIN public.ucat_sections sec ON sec.id=st.section_id WHERE qs.status='published' AND qs.deleted_at IS NULL AND sec.name='${section}' ORDER BY qs.id LIMIT 1)`
  sql(`DELETE FROM public.student_question_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_question_set_attempts WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='${session}'; DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_practice_sessions WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='${session}'; SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',${set('Quantitative Reasoning')}),jsonb_build_object('resource_kind','set','resource_id',${set('Verbal Reasoning')}),jsonb_build_object('resource_kind','mock','resource_id',(SELECT id FROM public.ucat_mocks WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)))); SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_start('${tutor}','${session}');`)
  const blocks = sql(`SELECT string_agg(id::text,',' ORDER BY position) FROM public.ucat_live_session_blocks WHERE session_id='${session}'`).split(',')
  const move = (block: string) => sql(`SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_move('${tutor}','${session}','${block}',(SELECT revision FROM public.ucat_live_sessions WHERE session_id='${session}'))`)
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
  await page.getByRole('radio').first().waitFor({ timeout: 60_000 })
  if (process.env.E2E_CALCULATOR_BEFORE) await page.screenshot({ path: `${process.env.E2E_CALCULATOR_BEFORE}/calculator-set-before.png`, animations: 'disabled' })
  const exercise = async (p: Page, mode: 'set' | 'mock', block: string) => {
    const response = p.waitForResponse((r) => r.url().includes(mode === 'set' ? '/save-choice' : '/mock-response') && r.ok())
    await p.getByRole('radio').first().check()
    await response
    const table = mode === 'set' ? 'ucat_live_student_set_attempts' : 'ucat_live_student_mock_attempts'
    const deadline = mode === 'set' ? 'deadline_at' : 'segment_deadline_at'
    const original = sql(`SELECT ${deadline}::text||'|'||responses::text FROM public.${table} WHERE session_id='${session}' AND block_id='${block}' AND student_id='${student}'`)
    const header = p.locator('[data-ucat-shell-root] header').first()
    const initial = await header.innerText()
    await expect(p.getByRole('button', { name: 'Calculator', exact: true })).toBeVisible({ timeout: 5000 })
    await p.getByRole('button', { name: 'Calculator', exact: true }).click()
    const panel = p.locator('[data-tour="question-engine-calculator-panel"]')
    await expect(panel).toBeVisible()
    await panel.getByRole('button', { name: '7', exact: true }).click()
    await panel.getByRole('button', { name: '+', exact: true }).click()
    await panel.getByRole('button', { name: '8', exact: true }).click()
    await panel.getByRole('button', { name: '=', exact: true }).click()
    await expect(panel.getByText('15.', { exact: true })).toBeVisible()
    await expect.poll(() => header.innerText(), { timeout: 5000 }).not.toBe(initial)
    expect(sql(`SELECT ${deadline}::text||'|'||responses::text FROM public.${table} WHERE session_id='${session}' AND block_id='${block}' AND student_id='${student}'`)).toBe(original)
    await expect(p.getByRole('radio').first()).toBeChecked()
    if (process.env.E2E_CALCULATOR_AFTER) await p.screenshot({ path: `${process.env.E2E_CALCULATOR_AFTER}/calculator-${mode}-${initial.includes('Quantitative Reasoning') ? 'qr' : 'vr'}-after.png`, animations: 'disabled' })
    await p.locator('[data-tour="question-engine-calculator-close"]').click()
    await expect(panel).toHaveCount(0)
    await p.keyboard.press('Alt+c')
    await expect(panel).toBeVisible()
    await p.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(panel).toHaveCount(0)
    await p.getByRole('button', { name: 'Previous', exact: true }).click()
    await expect(p.getByRole('radio').first()).toBeChecked()
  }
  await exercise(page, 'set', blocks[0])
  sql(`UPDATE public.ucat_live_student_set_attempts SET deadline_at=clock_timestamp()-interval '1 minute' WHERE session_id='${session}' AND block_id='${blocks[0]}' AND student_id='${student}'`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Set complete' })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveCount(0)
  move(blocks[1]); await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
  await page.getByRole('radio').first().waitFor({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toBeVisible()
  move(blocks[2]); await page.reload({ waitUntil: 'domcontentloaded' })
  const started = page.waitForResponse((r) => r.url().includes('/start-mock') && r.ok())
  await page.getByRole('button', { name: 'Start mock', exact: true }).click({ timeout: 90_000 }); await started
  await expect(page.getByRole('heading', { name: 'Instructions' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveCount(0)
  await page.goto('about:blank')
  sql(`UPDATE public.ucat_live_student_mock_attempts SET current_segment=(SELECT ordinality-1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value,ordinality) WHERE value->>'type'='questions' ORDER BY ordinality LIMIT 1),segment_deadline_at=clock_timestamp()+interval '10 minutes' WHERE session_id='${session}' AND block_id='${blocks[2]}' AND student_id='${student}'`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('radio').first().waitFor({ timeout: 90_000 })
  await exercise(page, 'mock', blocks[2])
  await page.goto('about:blank')
  sql(`UPDATE public.ucat_live_student_mock_attempts SET current_segment=(SELECT segment.ordinality-1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value,ordinality) JOIN public.question_stems_question_sets m ON m.question_set_id=(segment.value->>'set_id')::uuid JOIN public.question_stems st ON st.id=m.question_stem_id JOIN public.ucat_sections sec ON sec.id=st.section_id WHERE segment.value->>'type'='questions' AND sec.name='Quantitative Reasoning' ORDER BY segment.ordinality LIMIT 1),segment_deadline_at=clock_timestamp()+interval '10 minutes',current_question_id=NULL WHERE session_id='${session}' AND block_id='${blocks[2]}' AND student_id='${student}'`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('radio').first().waitFor({ timeout: 90_000 })
  await exercise(page, 'mock', blocks[2])
  await page.goto('about:blank')
  sql(`UPDATE public.ucat_live_student_mock_attempts SET current_segment=jsonb_array_length(segments)-1,segment_deadline_at=clock_timestamp()-interval '1 minute' WHERE session_id='${session}' AND block_id='${blocks[2]}' AND student_id='${student}'`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Mock complete' })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: 'Calculator', exact: true })).toHaveCount(0)
})

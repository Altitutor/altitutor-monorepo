import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Script } from 'node:vm'
import { expect, test } from '@playwright/test'

test('DEV-598: a completed live set refreshes the student preparation queue', async ({ page }) => {
  test.skip(process.env.E2E_OWNED_DATABASE !== '1', 'Requires an owned isolated development database')
  test.setTimeout(180_000)
  const root = resolve(process.cwd())
  const status = JSON.parse(execFileSync('python3', ['scripts/worktree_dev.py', 'status'], { cwd: root, encoding: 'utf8' })) as { phase: string; runtime: string; api_url: string; apps: { 'ucat-web': string } }
  const environment = JSON.parse(readFileSync(resolve(status.runtime, 'environment.json'), 'utf8')) as { DATABASE_URL: string; NEXT_PUBLIC_SUPABASE_URL: string }
  if (status.phase !== 'ready' || environment.DATABASE_URL !== process.env.DATABASE_URL || environment.NEXT_PUBLIC_SUPABASE_URL !== status.api_url || process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST !== resolve(status.runtime, 'ownership.json')) throw new Error('Verified isolated development database required')
  const database = new URL(environment.DATABASE_URL)
  if (!['127.0.0.1', 'localhost'].includes(database.hostname)) throw new Error('Loopback database required')
  const pgEnv: NodeJS.ProcessEnv = { ...process.env, PGHOST: database.hostname, PGPORT: database.port, PGDATABASE: database.pathname.slice(1), PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password) }
  delete pgEnv.PGHOSTADDR; delete pgEnv.PGSERVICE; delete pgEnv.PGSERVICEFILE
  const sql = (statement: string) => execFileSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement], { env: pgEnv, encoding: 'utf8' }).trim()
  const session = '50000000-0000-0000-0000-000000000005'
  const student = '10000000-0000-0000-0000-000000000001'
  const tutor = '00000000-0000-0000-0000-000000000010'
  sql(`DELETE FROM public.student_question_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_question_set_attempts WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='${session}'; DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_practice_sessions WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='${session}'; SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',(SELECT qs.id FROM public.question_sets qs JOIN public.question_stems_question_sets m ON m.question_set_id=qs.id JOIN public.question_stems st ON st.id=m.question_stem_id JOIN public.ucat_sections sec ON sec.id=st.section_id WHERE qs.status='published' AND qs.deleted_at IS NULL AND sec.name='Quantitative Reasoning' ORDER BY qs.id LIMIT 1)))); SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_start('${tutor}','${session}')`)
  const captures: Promise<void>[] = []
  const diagnostics: string[] = []
  page.on('requestfailed', request => { if (new URL(request.url()).pathname.endsWith('/layout.js')) diagnostics.push(`layout failed: ${request.failure()?.errorText}`) })
  page.on('pageerror', error => diagnostics.push(`page error: ${error.message}`))
  page.on('response', response => {
    if (!new URL(response.url()).pathname.endsWith('/layout.js')) return
    captures.push((async () => { try { const body = await response.body(); let parse = 'ok'; try { new Script(body.toString('utf8')) } catch (error) { parse = error instanceof Error ? error.message : String(error) }; diagnostics.push(`layout status=${response.status()} length=${response.headers()['content-length'] ?? 'unknown'} received=${body.length} parse=${parse}`) } catch (error) { diagnostics.push(`layout body unavailable: ${error instanceof Error ? error.message : String(error)}`) } })())
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    return route.continue()
  })
  await page.goto(`${status.apps['ucat-web']}/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  try { await page.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 }) } catch (error) { await Promise.allSettled(captures); console.error('Login hydration diagnostics:', diagnostics.join('\n')); throw error }
  await page.getByLabel('Email address').fill('alice.williams@student.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Start set', exact: true }).click({ timeout: 90_000 })
  await page.getByRole('radio').first().waitFor({ timeout: 60_000 })
  const answer = page.waitForResponse(response => response.url().includes('/save-choice') && response.ok())
  await page.getByRole('radio').first().check()
  await answer
  await expect.poll(() => sql(`SELECT count(*) FROM public.ucat_student_preparation_refresh_requests WHERE student_id='${student}' AND processing_started_at IS NOT NULL`)).toBe('0')
  sql(`DELETE FROM public.ucat_student_preparation_refresh_requests WHERE student_id='${student}'`)
  sql(`UPDATE public.ucat_live_student_set_attempts SET deadline_at=clock_timestamp()-interval '1 minute' WHERE session_id='${session}' AND student_id='${student}'`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Set complete' })).toBeVisible({ timeout: 90_000 })
  expect(sql(`SELECT count(*) FROM public.student_question_set_attempts WHERE live_session_id='${session}' AND student_id='${student}' AND completed_at IS NOT NULL`)).toBe('1')
  await expect.poll(() => sql(`SELECT coalesce((SELECT (completed_at IS NOT NULL AND completed_at >= requested_at AND processing_started_at IS NULL)::text FROM public.ucat_student_preparation_refresh_requests WHERE student_id='${student}'),'missing')`), { timeout: 30_000, message: 'The completed live set should process its preparation refresh' }).toBe('true')
})

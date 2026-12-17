import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

test('DEV-598: assigned students finish signup before live room or media access', async ({ page }) => {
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
  sql(`DELETE FROM public.student_question_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_question_set_attempts WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='${session}'; DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_practice_sessions WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; UPDATE public.students SET ucat_signup_completed_at=now(), ucat_onboarding_completed_at=now(), onboarding_progress=COALESCE(onboarding_progress, '{}'::jsonb) - 'ucat-guided-sampler-decided' WHERE id='${student}'; INSERT INTO public.sessions_students (session_id, student_id) VALUES ('${session}', '${student}') ON CONFLICT (session_id, student_id) DO NOTHING; UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='${session}'; SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',(SELECT id FROM public.question_sets WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)))); SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_start('${tutor}','${session}');`)
  const block = sql(`SELECT id FROM public.ucat_live_session_blocks WHERE session_id='${session}' ORDER BY position LIMIT 1`)
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call') && route.request().resourceType() !== 'fetch') return route.abort()
    return route.continue()
  })
  await page.goto(`${status.apps['ucat-web']}/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await page.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 })
  await page.getByLabel('Email address').fill('alice.williams@student.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Start set', exact: true }).waitFor({ timeout: 90_000 })
  sql(`INSERT INTO public.student_product_acquisition_attributions (student_id, product, self_reported_sources, self_reported_at) VALUES ('${student}', 'UCAT_WEB', ARRAY['friend_or_classmate'], now()) ON CONFLICT (student_id, product) DO UPDATE SET self_reported_sources=EXCLUDED.self_reported_sources, self_reported_at=EXCLUDED.self_reported_at; UPDATE public.students SET ucat_signup_completed_at=NULL, ucat_onboarding_completed_at=NULL WHERE id='${student}'`)
  const statuses = await page.evaluate(async ({ id, blockId }) => {
    const base = `/api/ucat/live-sessions/${id}`
    const fetchStatus = async (path: string, method = 'GET', body?: object) => (await fetch(`${base}/${path}`, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })).status
    return { join: await fetchStatus('join', 'POST'), state: await fetchStatus('state'), callMode: await fetchStatus('call'), callTicket: await fetchStatus('call', 'POST'), trainer: await fetchStatus('trainer-attempt', 'POST', { command: 'start', blockId }), moduleFile: await fetchStatus(`module-file?blockId=${blockId}&moduleBlockId=${blockId}`), cast: await fetchStatus('cast?generation=1') }
  }, { id: session, blockId: block })
  expect(statuses).toEqual({ join: 403, state: 403, callMode: 403, callTicket: 403, trainer: 403, moduleFile: 403, cast: 403 })
  const spoofed = await page.request.get(`${status.apps['ucat-web']}/sessions/${session}/live`, { headers: { 'x-ucat-signup-return': '//evil.example' }, maxRedirects: 0 })
  expect(spoofed.headers().location).toBe(`/signup/complete?redirect=%2Fsessions%2F${session}%2Flive`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(new RegExp(`/signup/complete\\?redirect=%2Fsessions%2F${session}%2Flive`), { timeout: 90_000 })
  await page.getByRole('heading', { name: 'Choose how to continue' }).waitFor({ timeout: 90_000 })
  const continueFree = page.getByRole('button', { name: 'Continue with Free' })
  await continueFree.waitFor({ timeout: 90_000 })
  if (process.env.E2E_EVIDENCE_SCREENSHOT) await page.screenshot({ path: process.env.E2E_EVIDENCE_SCREENSHOT, animations: 'disabled' })
  await continueFree.click()
  await page.getByRole('button', { name: /Already practicing/ }).click({ timeout: 90_000 })
  await page.getByRole('button', { name: /Start 2 .* questions/ }).click({ timeout: 90_000 })
  await page.getByRole('button', { name: 'Skip sample questions' }).click({ timeout: 90_000 })
  await expect(page).toHaveURL(new RegExp(`/sessions/${session}/live`), { timeout: 90_000 })
  await page.getByRole('button', { name: 'Start set', exact: true }).waitFor({ timeout: 90_000 })
  sql(`UPDATE public.students SET ucat_signup_completed_at=NULL, ucat_onboarding_completed_at=NULL WHERE id='${student}'`)
  await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(new RegExp(`/signup/complete\\?redirect=%2Fsessions%2F${session}%2Flive`), { timeout: 90_000 })
  await page.getByRole('button', { name: 'Continue with Free' }).click({ timeout: 90_000 })
  await expect(page).toHaveURL(new RegExp(`/sessions/${session}/live`), { timeout: 90_000 })
  await page.getByRole('button', { name: 'Start set', exact: true }).waitFor({ timeout: 90_000 })
  sql(`DELETE FROM public.sessions_students WHERE session_id='${session}' AND student_id='${student}'`)
  expect((await page.request.post(`${status.apps['ucat-web']}/api/ucat/live-sessions/${session}/join`)).status()).toBe(403)
})

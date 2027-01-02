import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Script } from 'node:vm'
import { expect, test } from '@playwright/test'

test('DEV-598: an assigned student sees waiting details and visible participant presence', async ({ page }) => {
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
  const alice = '10000000-0000-0000-0000-000000000001'
  const bob = '10000000-0000-0000-0000-000000000002'
  const charlie = '10000000-0000-0000-0000-000000000003'
  const tutor = '00000000-0000-0000-0000-000000000010'
  sql(`DELETE FROM public.ucat_live_student_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; INSERT INTO public.sessions_students (session_id,student_id) VALUES ('${session}','${alice}'),('${session}','${bob}'),('${session}','${charlie}') ON CONFLICT (session_id,student_id) DO NOTHING; UPDATE public.students SET account_class=CASE WHEN id='${charlie}' THEN 'internal_test' ELSE 'external' END WHERE id IN ('${alice}','${bob}','${charlie}'); UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at='2027-01-06 01:30:00+00',end_at='2027-01-06 03:00:00+00' WHERE id='${session}'; INSERT INTO public.staff_subjects (staff_id,subject_id) SELECT '${tutor}',id FROM public.subjects WHERE name='UCAT' ON CONFLICT DO NOTHING; SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(jsonb_build_object('resource_kind','learning-module','resource_id','f2000000-0000-4000-8000-000000000001')))`)
  const bundleEvidence: string[] = []
  const captures: Promise<void>[] = []
  page.on('requestfailed', (request) => { if (new URL(request.url()).pathname.endsWith('/layout.js')) bundleEvidence.push(`request failed: ${request.failure()?.errorText}`) })
  page.on('pageerror', (error) => bundleEvidence.push(`page error: ${error.message}`))
  page.on('response', (response) => {
    if (!new URL(response.url()).pathname.endsWith('/layout.js')) return
    captures.push((async () => {
      try {
        const body = await response.body()
        let parse = 'ok'
        try { new Script(body.toString('utf8')) } catch (error) { parse = error instanceof Error ? error.message : String(error) }
        bundleEvidence.push(`layout: status=${response.status()} length=${response.headers()['content-length'] ?? 'unknown'} received=${body.length} parse=${parse}`)
      } catch (error) { bundleEvidence.push(`layout body unavailable: ${error instanceof Error ? error.message : String(error)}`) }
    })())
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort()
    if (url.pathname.endsWith('/call')) return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
    return route.continue()
  })
  await page.goto(`${status.apps['ucat-web']}/login?redirect=/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
  try { await page.locator('form[data-hydrated="true"]').waitFor({ timeout: 90_000 }) } catch (error) {
    await Promise.allSettled(captures)
    console.error('Login hydration diagnostics:', bundleEvidence.join('\n'))
    throw error
  }
  await page.getByLabel('Email address').fill('alice.williams@student.test')
  await page.getByLabel('Password').fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const details = page.getByRole('region', { name: 'Session details' })
  const participants = page.getByRole('region', { name: 'Participants' })
  await expect(details).toContainText('6 Jan 2027', { timeout: 90_000 })
  await expect(details).toContainText('12:00 pm')
  await expect(details).toContainText('90 minutes')
  await expect(details).toContainText('In person')
  await expect(participants).toContainText('John Doe')
  await expect(participants.getByRole('listitem').filter({ hasText: 'Alice Williams' })).toContainText('Joined')
  await expect(participants.getByRole('listitem').filter({ hasText: 'Bob Taylor' })).toContainText('Not joined')
  await expect(participants).not.toContainText('Charlie Martinez')
  sql(`INSERT INTO public.ucat_live_student_presence (session_id,student_id,last_seen_at) VALUES ('${session}','${bob}',now()) ON CONFLICT (session_id,student_id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at`)
  await expect(participants.getByRole('listitem').filter({ hasText: 'Bob Taylor' }).getByText('Joined', { exact: true })).toBeVisible({ timeout: 15_000 })
  const overview = await page.evaluate(async (id) => { const response = await fetch(`/api/ucat/live-sessions/${id}/overview`); return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() } }, session)
  expect(overview.status).toBe(200)
  expect(overview.cache).toContain('no-store')
  expect(JSON.stringify(overview.body)).not.toContain('Charlie Martinez')
  if (process.env.E2E_WAITING_SCREENSHOT) await page.screenshot({ path: process.env.E2E_WAITING_SCREENSHOT, animations: 'disabled' })
  sql(`DELETE FROM public.sessions_students WHERE session_id='${session}' AND student_id='${alice}'`)
  await expect(page.getByRole('alert').filter({ hasText: 'not currently assigned' })).toBeVisible({ timeout: 15_000 })
  const denied = await page.evaluate(async (id) => (await fetch(`/api/ucat/live-sessions/${id}/overview`)).status, session)
  expect(denied).toBe(403)
  sql(`INSERT INTO public.sessions_students (session_id,student_id) VALUES ('${session}','${alice}') ON CONFLICT (session_id,student_id) DO NOTHING; INSERT INTO public.ucat_live_student_presence (session_id,student_id,last_seen_at) VALUES ('${session}','${alice}',now()) ON CONFLICT (session_id,student_id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at`)
  expect(await page.evaluate(async (id) => (await fetch(`/api/ucat/live-sessions/${id}/overview`)).status, session)).toBe(200)
  sql(`UPDATE public.students SET ucat_signup_completed_at=NULL WHERE id='${alice}'`)
  try {
    expect(await page.evaluate(async (id) => (await fetch(`/api/ucat/live-sessions/${id}/overview`)).status, session)).toBe(403)
  } finally {
    sql(`UPDATE public.students SET ucat_signup_completed_at=now() WHERE id='${alice}'`)
  }
})

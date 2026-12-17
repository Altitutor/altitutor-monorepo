import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Script } from 'node:vm'
import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'

for (const kind of ['direct', 'embedded'] as const) {
  test(`DEV-598: a completed ${kind} live skill trainer refreshes preparation`, async ({ page }) => {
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
    const trainer = kind === 'direct' ? 'a1000001-0000-4000-8000-000000000003' : 'a1000001-0000-4000-8000-000000000001'
    const resource = kind === 'direct' ? `jsonb_build_object('resource_kind','skill-trainer','resource_id','${trainer}')` : "jsonb_build_object('resource_kind','learning-module','resource_id','f2000000-0000-4000-8000-000000000001')"
    const table = kind === 'direct' ? 'ucat_live_student_trainer_attempts' : 'ucat_live_student_module_trainer_attempts'
    const task = 'a5980000-0000-4000-8000-000000000829'
    execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', 'supabase/seed/manual/ucat_skill_trainer_sample_items.sql'], { env: pgEnv, stdio: 'ignore' })
    sql(`DELETE FROM public.student_question_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_question_set_attempts WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='${session}'; DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='${session}'; DELETE FROM public.student_practice_sessions WHERE live_session_id='${session}'; DELETE FROM public.ucat_live_student_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_session_presence WHERE session_id='${session}'; DELETE FROM public.ucat_live_sessions WHERE session_id='${session}'; INSERT INTO public.sessions_students(session_id,student_id) VALUES ('${session}','${student}') ON CONFLICT DO NOTHING; UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='${session}'; SELECT public.ucat_live_replace_attachments('${tutor}','${session}',jsonb_build_array(${resource})); SELECT public.ucat_live_join('${tutor}','${session}'); SELECT public.ucat_live_start('${tutor}','${session}'); DELETE FROM public.ucat_student_study_plan_tasks WHERE id='${task}'; INSERT INTO public.ucat_student_study_plan_tasks (id,generation_id,student_id,scheduled_date,sort_order,task_type,status,title,estimated_minutes,skill_trainer_id) SELECT '${task}',g.id,'${student}',(now() AT TIME ZONE COALESCE(s.timezone,'Australia/Adelaide'))::date,9999,'skill_trainer','planned','Timed trainer',1,'${trainer}' FROM public.ucat_student_study_plan_generations g JOIN public.students s ON s.id=g.student_id WHERE g.student_id='${student}' AND g.superseded_at IS NULL`)
    const captures: Promise<void>[] = []
    const diagnostics: string[] = []
    page.on('requestfailed', request => { if (new URL(request.url()).pathname.endsWith('/layout.js')) diagnostics.push(`layout failed: ${request.failure()?.errorText}`) })
    page.on('pageerror', error => diagnostics.push(`page error: ${error.message}`))
    page.on('response', response => {
      if (!new URL(response.url()).pathname.endsWith('/layout.js')) return
      captures.push((async () => { try { const body = await response.body(); let parse = 'ok'; try { new Script(body.toString('utf8')) } catch (error) { parse = error instanceof Error ? error.message : String(error); try { const emitted = readFileSync(resolve(root, 'apps/ucat-web/.next-isolated/dev/static/chunks/app/layout.js')); diagnostics.push(`layout emitted=${emitted.length} prefixMatch=${body.equals(emitted.subarray(0, body.length))} receivedSha256=${createHash('sha256').update(body).digest('hex')} emittedSha256=${createHash('sha256').update(emitted).digest('hex')}`) } catch { diagnostics.push('emitted layout unavailable for comparison') } }; diagnostics.push(`layout status=${response.status()} length=${response.headers()['content-length'] ?? 'unknown'} received=${body.length} parse=${parse}`) } catch (error) { diagnostics.push(`layout body unavailable: ${error instanceof Error ? error.message : String(error)}`) } })())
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
    await page.getByRole('button', { name: 'Start skill trainer', exact: true }).click({ timeout: 90_000 })
    await expect.poll(() => sql(`SELECT count(*) FROM public.${table} WHERE session_id='${session}' AND student_id='${student}'`)).toBe('1')
    await expect.poll(() => sql(`SELECT count(*) FROM public.ucat_student_preparation_refresh_requests WHERE student_id='${student}' AND processing_started_at IS NOT NULL`)).toBe('0')
    sql(`DELETE FROM public.ucat_student_preparation_refresh_requests WHERE student_id='${student}'`)
    await page.goto('about:blank')
    sql(`UPDATE public.${table} SET state=jsonb_set(state,'{attempt,ends_at}',to_jsonb((clock_timestamp()-interval '1 minute')::text)) WHERE session_id='${session}' AND student_id='${student}'`)
    await page.goto(`${status.apps['ucat-web']}/sessions/${session}/live`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Start skill trainer', exact: true }).click({ timeout: 90_000 })
    await expect(page.getByRole('heading', { name: 'Skill trainer complete' })).toBeVisible({ timeout: 90_000 })
    await expect.poll(() => sql(`SELECT coalesce((SELECT (completed_at IS NOT NULL AND completed_at >= requested_at AND processing_started_at IS NULL)::text FROM public.ucat_student_preparation_refresh_requests WHERE student_id='${student}'),'missing')`), { timeout: 30_000, message: 'A completed live trainer should process its preparation refresh' }).toBe('true')
    const attempt = sql(`SELECT id FROM public.${table} WHERE session_id='${session}' AND student_id='${student}'`)
    expect(sql(`SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('${student}') WHERE id='${attempt}' AND skill_trainer_id='${trainer}' AND completed_at IS NOT NULL`)).toBe('1')
    expect(sql(`SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('10000000-0000-0000-0000-000000000002') WHERE id='${attempt}'`)).toBe('0')
    await expect.poll(() => sql(`SELECT status || ':' || coalesce(matched_activity_id::text,'') FROM public.ucat_student_study_plan_tasks WHERE id='${task}'`), { timeout: 30_000, message: 'The completed trainer should reconcile the matching Study-plan task' }).toBe(`completed:${attempt}`)
  })
}

BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
UPDATE public.students SET status = NULL WHERE id = '10000000-0000-0000-0000-000000000005';
UPDATE public.students SET status = 'TRIAL' WHERE id = '10000000-0000-0000-0000-000000000006';
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('50000000-0000-0000-0000-000000000005');
INSERT INTO public.sessions_students(id, session_id, student_id)
VALUES ('22222222-2222-4222-8222-222222222222', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')
ON CONFLICT (session_id, student_id) DO NOTHING;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(jsonb_array_length(public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000005', 'Edward Lee')), 1, 'DEV-598: AdminStaff can find a null-status online student in the active live session');
SELECT is(jsonb_array_length(public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000005', 'Alice Williams')), 1, 'DEV-598: active in-person students remain eligible');
SELECT is(jsonb_array_length(public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000005', 'Fiona Harris')), 1, 'DEV-598: in-person trial students remain eligible');
SELECT is(jsonb_array_length(public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000005', 'George Clark')), 0, 'DEV-598: discontinued in-person students are excluded');
SELECT is((public.search_students_admin(p_search := 'Edward Lee', p_statuses := ARRAY['ACTIVE','TRIAL'])->>'total')::integer, 0, 'DEV-598: the ordinary in-person status filter is unchanged');
SELECT is(public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000004', 'Edward Lee'), NULL::jsonb, 'DEV-598: another session does not use live UCAT search');
UPDATE public.ucat_live_sessions SET ended_at = now() WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT is(public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000005', 'Edward Lee'), NULL::jsonb, 'DEV-598: an ended session does not use live UCAT search');
UPDATE public.ucat_live_sessions SET ended_at = NULL WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.ucat_live_admin_roster_candidates('50000000-0000-0000-0000-000000000005', 'Edward Lee')$$, '42501', 'Admin access required', 'DEV-598: a tutor cannot search the AdminStaff roster candidates');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$INSERT INTO public.sessions_students(id, session_id, student_id) VALUES ('11111111-1111-4111-8111-111111111111', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000005')$$, '42501', NULL, 'DEV-598: a tutor cannot insert a live roster row directly');
SELECT lives_ok($$DELETE FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000005'$$, 'DEV-598: direct tutor removal is filtered by row-level security');
RESET ROLE;
SELECT ok(EXISTS (SELECT 1 FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598: the roster member remains after the tutor removal attempt');
SELECT * FROM finish();
ROLLBACK;

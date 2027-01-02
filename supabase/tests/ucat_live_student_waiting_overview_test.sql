BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000003')
ON CONFLICT (session_id, student_id) DO NOTHING;
UPDATE public.students SET account_class = 'internal_test' WHERE id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003');
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT throws_ok($$SELECT public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: a rostered student without room presence cannot read the overview');
INSERT INTO public.ucat_live_student_presence (session_id, student_id, last_seen_at) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', now() - interval '1 minute');
SELECT throws_ok($$SELECT public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: stale room presence cannot read the overview');
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001';
INSERT INTO public.ucat_live_student_presence (session_id, student_id, last_seen_at) VALUES
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', now()),
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002', now() - interval '1 minute'),
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000003', now());
SELECT ok((SELECT (public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->>'start_at')::timestamptz = start_at FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005'), 'DEV-598: assigned student sees the scheduled start');
SELECT is((public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->>'online')::boolean, false, 'DEV-598: a class without online delivery is in person');
INSERT INTO public.ucat_live_session_delivery (session_id, online, name) VALUES ('50000000-0000-0000-0000-000000000005', true, 'UCAT online workshop') ON CONFLICT (session_id) DO UPDATE SET online = true, name = EXCLUDED.name;
SELECT is((public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->>'online')::boolean, true, 'DEV-598: online delivery is labelled online');
SELECT is(public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->>'name', 'UCAT online workshop', 'DEV-598: the configured online session name is shown');
SELECT is((SELECT jsonb_array_length(public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'students')), 2, 'DEV-598: the student sees self and an external peer but not an internal peer');
SELECT ok((SELECT (entry->>'joined')::boolean FROM jsonb_array_elements(public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'students') entry WHERE entry->>'name' = 'Alice Williams'), 'DEV-598: the internal actor can see their own fresh presence');
SELECT ok((SELECT NOT (entry->>'joined')::boolean FROM jsonb_array_elements(public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'students') entry WHERE entry->>'name' = 'Bob Taylor'), 'DEV-598: stale peer presence is not joined');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_waiting_overview(uuid,uuid)', 'EXECUTE'), 'DEV-598: authenticated clients cannot supply an actor directly');
DELETE FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001';
INSERT INTO public.ucat_live_student_presence (session_id, student_id, last_seen_at) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', now()) ON CONFLICT (session_id, student_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
SELECT throws_ok($$SELECT public.ucat_live_student_waiting_overview('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: removal denies overview even if presence remains');
SELECT * FROM finish();
ROLLBACK;

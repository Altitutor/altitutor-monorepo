BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002') ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(
  jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM public.question_sets WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),
  jsonb_build_object('resource_kind', 'question', 'resource_id', 'b6fca339-3b3c-21de-c209-df157db4c55d')
));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
INSERT INTO public.ucat_live_student_presence (session_id, student_id, last_seen_at) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', now());
SELECT public.ucat_live_student_start_set('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005'), 4::bigint, 'DEV-598: assigned tutor sees both blocks for both rostered students');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000002' AND completed IS NULL), 2::bigint, 'DEV-598: an unstarted student has no recorded work on either block');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 1 AND completed IS NULL), 2::bigint, 'DEV-598: the untouched block is listed for each student');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001' AND position = 0 AND completed = false), 1::bigint, 'DEV-598: an existing partial attempt remains a single partial row');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005' AND completed IS NULL AND (score IS NOT NULL OR total IS NOT NULL)), 'DEV-598: no scores are invented for unrecorded work');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint, 'DEV-598: an unassigned tutor cannot see the roster or review');
RESET ROLE;
SELECT is(jsonb_array_length(public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 0), '10000000-0000-0000-0000-000000000001')->'questions'), 0, 'DEV-598: a partial attempt with no answers does not expose untouched questions');
SELECT throws_ok($$SELECT public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 0), '10000000-0000-0000-0000-000000000002')$$, 'PT409', 'No set attempt for this block', 'DEV-598: an unstarted student does not acquire an attempt review');
SELECT * FROM finish();
ROLLBACK;

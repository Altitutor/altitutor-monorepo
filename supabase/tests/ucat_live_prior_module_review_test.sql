BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'), ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002') ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, require_completion_before_next, content, question_id) VALUES ('a5980000-0000-4000-8000-000000000101', 'f2000000-0000-4000-8000-000000000001', 'question', 10001, false, '{}'::jsonb, 'b6fca339-3b3c-21de-c209-df157db4c55d');
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, require_completion_before_next, content, skill_trainer_id) VALUES ('a5980000-0000-4000-8000-000000000103', 'f2000000-0000-4000-8000-000000000001', 'skill_trainer', 10003, false, '{}'::jsonb, 'a1000001-0000-4000-8000-000000000001');
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(jsonb_build_object('resource_kind', 'learning-module', 'resource_id', 'f2000000-0000-4000-8000-000000000001'), jsonb_build_object('resource_kind', 'learning-module', 'resource_id', 'f2000000-0000-4000-8000-000000000001')));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 'a5980000-0000-4000-8000-000000000101');
SELECT public.ucat_live_student_module_trainer_start('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 'a5980000-0000-4000-8000-000000000103', jsonb_build_object('attempt', jsonb_build_object('score', 10, 'current_item_index', 1, 'started_at', now() - interval '2 minutes', 'completed_at', NULL, 'ends_at', now() + interval '1 hour'), 'isCompleted', false));
CREATE TEMP TABLE prior_block AS SELECT active_block_id AS id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
GRANT SELECT ON prior_block TO authenticated;
SELECT public.ucat_live_student_module_save_question_response(
 '10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM prior_block),
 'a5980000-0000-4000-8000-000000000101', 'b6fca339-3b3c-21de-c209-df157db4c55d',
 jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option.value->>'id' FROM public.ucat_live_student_question_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot->0->'options') option WHERE attempt.module_block_id = 'a5980000-0000-4000-8000-000000000101' AND option.value->>'answer_key_value' = 'correct' LIMIT 1)));
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_recorded_work WHERE session_id = '50000000-0000-0000-0000-000000000005' AND block_id = (SELECT id FROM prior_block)), 2::bigint, 'DEV-598 tutor sees recorded Lesson exercises after moving');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_recorded_work WHERE session_id = '50000000-0000-0000-0000-000000000005' AND block_id <> (SELECT id FROM prior_block)), 0::bigint, 'DEV-598 repeated Lesson occurrence does not inherit work');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_recorded_work WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint, 'DEV-598 another tutor cannot see recorded Lesson work');
RESET ROLE;
SELECT is(jsonb_array_length(public.ucat_live_tutor_current_module_questions('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM prior_block), 'a5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001')->'questions'), 1, 'DEV-598 assigned present tutor can inspect a recorded previous Lesson answer');
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_module_questions('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', (SELECT id FROM prior_block), 'a5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598 another tutor cannot inspect prior answers');
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_module_questions('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM prior_block), 'a5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000003')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598 tutor cannot inspect an off-roster student');
UPDATE public.ucat_live_session_presence SET last_seen_at = now() - interval '1 minute' WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_module_questions('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM prior_block), 'a5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598 stale tutor presence cannot inspect prior answers');
SELECT * FROM finish();
ROLLBACK;

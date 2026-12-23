BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT'), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'), ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002') ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, require_completion_before_next, content, question_id) VALUES ('a5980000-0000-4000-8000-000000000101', 'f2000000-0000-4000-8000-000000000001', 'question', 10001, false, '{}'::jsonb, 'b6fca339-3b3c-21de-c209-df157db4c55d');
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, require_completion_before_next, content, skill_trainer_id) VALUES ('a5980000-0000-4000-8000-000000000103', 'f2000000-0000-4000-8000-000000000001', 'skill_trainer', 10003, false, '{}'::jsonb, 'a1000001-0000-4000-8000-000000000001');
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010','50000000-0000-0000-0000-000000000005',jsonb_build_array(jsonb_build_object('resource_kind','learning-module','resource_id','f2000000-0000-4000-8000-000000000001'),jsonb_build_object('resource_kind','skill-trainer','resource_id','a1000001-0000-4000-8000-000000000001')));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010','50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010','50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005',(SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),'a5980000-0000-4000-8000-000000000101');
SELECT public.ucat_live_student_module_save_question_response(
 '10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005',
 (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
 'a5980000-0000-4000-8000-000000000101', 'b6fca339-3b3c-21de-c209-df157db4c55d',
 jsonb_build_object('kind','single_select','selectedOptionId', (SELECT option.value->>'id' FROM public.ucat_live_student_question_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot->0->'options') option WHERE attempt.module_block_id = 'a5980000-0000-4000-8000-000000000101' AND option.value->>'answer_key_value' = 'correct' LIMIT 1)));
SELECT ok(public.ucat_live_student_module_questions_record_current_score(
 '10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005',
 (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
 'a5980000-0000-4000-8000-000000000101',
 (SELECT responses FROM public.ucat_live_student_question_attempts WHERE module_block_id = 'a5980000-0000-4000-8000-000000000101'), 1, 1), 'DEV-598 records a response-matched Lesson score');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT ok((SELECT answered_count = 1 AND score = 1 AND correct_count = 1 FROM public.vtutor_ucat_live_lesson_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND module_block_id = 'a5980000-0000-4000-8000-000000000101' AND student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598 assigned tutor sees current Lesson aggregate');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_lesson_progress WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint, 'DEV-598 another tutor cannot read Lesson marks');
RESET ROLE;
SELECT public.ucat_live_student_module_save_question_response(
 '10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005',
 (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
 'a5980000-0000-4000-8000-000000000101', 'b6fca339-3b3c-21de-c209-df157db4c55d',
 '{"kind":"single_select","selectedOptionId":null}'::jsonb);
SELECT is(public.ucat_live_student_module_questions_record_current_score(
 '10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000005',
 (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
 'a5980000-0000-4000-8000-000000000101',
 (SELECT current_score_responses FROM public.ucat_live_student_question_attempts WHERE module_block_id = 'a5980000-0000-4000-8000-000000000101'), 1, 1), false, 'DEV-598 a stale score cannot overwrite a cleared response');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_module_questions_current_score_input(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598 student role cannot read the marking snapshot');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT ok((SELECT answered_count = 0 AND score IS NULL AND correct_count IS NULL FROM public.vtutor_ucat_live_lesson_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND module_block_id = 'a5980000-0000-4000-8000-000000000101' AND student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598 clearing a response suppresses stale marks');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

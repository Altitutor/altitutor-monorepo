BEGIN;
SELECT plan(18);
UPDATE public.ucat_online_cast_configuration SET enabled = true WHERE singleton;

CREATE TEMP TABLE online_cast_question AS
SELECT question.id AS question_id, stem.id AS stem_id
FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL)
ORDER BY question.id LIMIT 1;
UPDATE public.question_stems SET stem_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Every clinician has completed safety training."}]}]}'::jsonb WHERE id = (SELECT stem_id FROM online_cast_question);
UPDATE public.ucat_questions SET question_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Which conclusion follows?"}]}]}', answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE EXPLANATION"}]}'::jsonb WHERE id = (SELECT question_id FROM online_cast_question);
UPDATE public.question_answer_options SET answer_text = '{"type":"doc","content":[{"type":"text","text":"Every clinician is trained."}]}', answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE OPTION EXPLANATION"}]}'::jsonb WHERE question_id = (SELECT question_id FROM online_cast_question);
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000072', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type,
  start_at + interval '220 days', end_at + interval '220 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000072', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000072');
INSERT INTO public.ucat_live_session_delivery (session_id, online) VALUES ('a5980000-0000-4000-8000-000000000072', true);
INSERT INTO public.ucat_live_session_blocks (id, session_id, position, resource_kind, resource_id)
SELECT 'a5980000-0000-4000-8000-000000000073', 'a5980000-0000-4000-8000-000000000072', 0, 'question', question_id FROM online_cast_question;
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000073' WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000072', '10000000-0000-0000-0000-000000000001');
UPDATE public.students SET ucat_signup_completed_at = now() WHERE id = '10000000-0000-0000-0000-000000000001';

SELECT is(public.ucat_online_cast_presenter_available('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072'), true, 'DEV-598: a present assigned tutor can see the enabled cast controls');
SELECT is(public.ucat_online_cast_present_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question)), 1::bigint, 'DEV-598: initial presentation has generation one');
SELECT ok(public.ucat_online_cast_clear('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 1), 'DEV-598: the presenter can close the current generation');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'waiting', 'DEV-598: a normal close clears the audience');
SELECT is(public.ucat_online_cast_present_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question)), 3::bigint, 'DEV-598: a later selection gets a new generation');
SELECT is(public.ucat_online_cast_clear('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 1), false, 'DEV-598: a stale close does not clear a newer selection');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'presented', 'DEV-598: the newer selection stays visible');
SELECT throws_ok($$SELECT public.ucat_online_cast_clear('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000072', 3)$$, '42501', NULL, 'DEV-598: an unassigned tutor cannot clear');
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000011', 'SECONDARY_TUTOR');
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000011');
SELECT is(public.ucat_online_cast_clear('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000072', 3), false, 'DEV-598: another present assigned tutor cannot clear the presenter selection');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'presented', 'DEV-598: another tutor cannot remove the selection');
UPDATE public.ucat_online_cast_configuration SET enabled = false WHERE singleton;
SELECT is(public.ucat_online_cast_presenter_available('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072'), false, 'DEV-598: the tutor controls stay unavailable when cast is disabled');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_online_cast_presenter_available(uuid,uuid)', 'EXECUTE'), 'DEV-598: the availability reader is service-only');
SELECT throws_ok($$SELECT public.ucat_online_cast_clear('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 3)$$, '42501', NULL, 'DEV-598: clearing remains disabled with the feature gate');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_online_cast_clear(uuid,uuid,bigint)', 'EXECUTE'), 'DEV-598: browser roles cannot impersonate the presenter');
UPDATE public.ucat_online_cast_configuration SET enabled = true WHERE singleton;
INSERT INTO public.ucat_learning_module_blocks(id, learning_module_id, block_type, index, require_completion_before_next, content, question_id)
SELECT 'a5980000-0000-4000-8000-000000000101', 'f2000000-0000-4000-8000-000000000001', 'question', 10001, false, '{}'::jsonb, question_id FROM online_cast_question;
INSERT INTO public.ucat_live_session_blocks(id, session_id, position, resource_kind, resource_id)
VALUES ('a5980000-0000-4000-8000-000000000102', 'a5980000-0000-4000-8000-000000000072', 1, 'learning-module', 'f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000102', revision = revision + 1 WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
SELECT lives_ok($$SELECT public.ucat_online_cast_present_module_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000102', (SELECT question_id FROM online_cast_question), 'a5980000-0000-4000-8000-000000000101')$$, 'DEV-598: the tutor can present a question from its active Lesson placement');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->'content'->>'prompt', 'Which conclusion follows?', 'DEV-598: the audience sees the Lesson question');
SELECT throws_ok($$SELECT public.ucat_online_cast_present_module_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000102', (SELECT question_id FROM online_cast_question), 'a5980000-0000-4000-8000-000000000099')$$, '22023', NULL, 'DEV-598: an unrelated Lesson placement cannot authorize the question');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_online_cast_present_module_question(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: the Lesson selection boundary is service-only');
SELECT * FROM finish();
ROLLBACK;

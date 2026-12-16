BEGIN;
SELECT plan(8);

CREATE TEMP TABLE cast_fixture AS
SELECT question.id AS question_id, stem.id AS stem_id
FROM public.ucat_questions question
JOIN public.question_stems stem ON stem.id = question.question_stem_id
WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL)
ORDER BY question.id LIMIT 1;

UPDATE public.question_stems SET stem_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Every clinician has completed safety training."}]}]}'::jsonb WHERE id = (SELECT stem_id FROM cast_fixture);
UPDATE public.ucat_questions SET question_text = '{"type":"doc","attrs":{"text":"PRIVATE ATTR"},"content":[{"type":"paragraph","content":[{"type":"text","text":"Which conclusion follows?","marks":[{"type":"bold"}]}]},{"type":"inlineMath","attrs":{"latex":"x+1","private":"PRIVATE MATH"}},{"type":"image","attrs":{"src":"https://example.com/diagram.png","alt":"Diagram","private":"PRIVATE IMAGE"}}]}'::jsonb,
  answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE EXPLANATION"}]}'::jsonb WHERE id = (SELECT question_id FROM cast_fixture);
UPDATE public.question_answer_options SET answer_text = '{"type":"doc","content":[{"type":"text","text":"Every clinician is trained."}]}'::jsonb,
  answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE OPTION"}]}'::jsonb WHERE question_id = (SELECT question_id FROM cast_fixture);

INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000022', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type,
  start_at + interval '200 days', end_at + interval '200 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000022');
INSERT INTO public.ucat_live_session_blocks (id, session_id, position, resource_kind, resource_id)
SELECT 'a5980000-0000-4000-8000-000000000023', 'a5980000-0000-4000-8000-000000000022', 0, 'question', question_id FROM cast_fixture;
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000023' WHERE session_id = 'a5980000-0000-4000-8000-000000000022';
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');

SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 'a5980000-0000-4000-8000-000000000023', (SELECT question_id FROM cast_fixture));


SELECT is(public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 1)->>'prompt', 'Which conclusion follows?', 'DEV-598: current presenter can read the cast');
SELECT ok(position('PRIVATE' in public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 1)::text) = 0, 'DEV-598: presenter projection excludes private content');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: an unassigned tutor cannot read the cast');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: a student cannot use the presenter reader');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 2)$$, 'PT409', 'Cast is no longer current', 'DEV-598: a stale generation cannot be read');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_cast_presenter_projection(uuid,uuid,bigint)', 'EXECUTE') AND has_function_privilege('service_role', 'public.ucat_live_cast_presenter_projection(uuid,uuid,bigint)', 'EXECUTE'), 'DEV-598: only the service can call the presenter reader');
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000011', 'SECONDARY_TUTOR');
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000011');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not the cast presenter', 'DEV-598: another present tutor cannot use this presenter reader');
DELETE FROM public.sessions_staff WHERE session_id = 'a5980000-0000-4000-8000-000000000022' AND staff_id = '00000000-0000-0000-0000-000000000010';
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: a removed presenter cannot read the cast');
SELECT * FROM finish();
ROLLBACK;

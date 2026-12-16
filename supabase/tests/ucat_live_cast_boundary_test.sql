BEGIN;
SELECT plan(25);

CREATE TEMP TABLE cast_fixture AS
SELECT question.id AS question_id, stem.id AS stem_id
FROM public.ucat_questions question
JOIN public.question_stems stem ON stem.id = question.question_stem_id
WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL)
ORDER BY question.id LIMIT 1;
SELECT is((SELECT count(*) FROM cast_fixture), 1::bigint, 'DEV-598: a seeded question is available for the cast fixture');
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

SELECT is(public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 'a5980000-0000-4000-8000-000000000023', (SELECT question_id FROM cast_fixture)), 1::bigint, 'DEV-598: a present assigned tutor starts generation one');
CREATE TEMP TABLE cast_projection AS SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 1) AS value;
SELECT is((SELECT value->>'stem' FROM cast_projection), 'Every clinician has completed safety training.', 'DEV-598: the eligible student receives the presented stem text');
SELECT is((SELECT value->>'prompt' FROM cast_projection), 'Which conclusion follows?', 'DEV-598: the eligible student receives the presented question text');
SELECT is((SELECT value->'options'->>0 FROM cast_projection), 'Every clinician is trained.', 'DEV-598: the eligible student receives option text');
SELECT is((SELECT array_agg(key ORDER BY key) FROM cast_projection, jsonb_object_keys(value) key), ARRAY['options','optionsRich','prompt','promptRich','stem','stemRich']::text[], 'DEV-598: the cast projection has only audience fields');
SELECT is((SELECT value->'promptRich'->'content'->0->'content'->0->'marks'->0->>'type' FROM cast_projection), 'bold', 'DEV-598: cast question formatting is preserved');
SELECT is((SELECT value->'promptRich'->'content'->1->'attrs'->>'latex' FROM cast_projection), 'x+1', 'DEV-598: cast question mathematics is preserved');
SELECT is((SELECT value->'promptRich'->'content'->2->'attrs'->>'alt' FROM cast_projection), 'Diagram', 'DEV-598: cast question image metadata is preserved');
SELECT ok((SELECT value::text NOT LIKE '%PRIVATE%' AND value::text NOT LIKE '%answerKey%' FROM cast_projection), 'DEV-598: explanations, answer keys and non-content attributes are absent');
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: an outsider cannot read cast content');
SELECT throws_ok($$SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000022', 'a5980000-0000-4000-8000-000000000023', (SELECT question_id FROM cast_fixture))$$, '42501', 'Not present in this UCAT session', 'DEV-598: an unassigned tutor cannot present');
DELETE FROM public.sessions_students WHERE session_id = 'a5980000-0000-4000-8000-000000000022' AND student_id = '10000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: a removed student cannot read the cast');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: stale presence without a roster assignment cannot authorize the cast');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001') ON CONFLICT DO NOTHING;
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 1)$$, '42501', 'Not present in this UCAT session', 'DEV-598: assignment to another session does not authorize this cast');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001') ON CONFLICT (session_id, student_id) DO UPDATE SET last_seen_at = now();
SELECT is(public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 'a5980000-0000-4000-8000-000000000023', (SELECT question_id FROM cast_fixture)), 2::bigint, 'DEV-598: presenting again advances the generation');
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 1)$$, 'PT409', 'Cast is no longer current', 'DEV-598: the previous generation cannot be read');
UPDATE public.ucat_live_sessions SET revision = revision + 1 WHERE session_id = 'a5980000-0000-4000-8000-000000000022';
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 2)$$, 'PT409', 'Cast is no longer current', 'DEV-598: a changed live session revision fences the previous cast');
SELECT is(public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 'a5980000-0000-4000-8000-000000000023', (SELECT question_id FROM cast_fixture)), 3::bigint, 'DEV-598: presenting after a revision advances the generation');
UPDATE public.ucat_live_session_presence SET last_seen_at = now() - interval '36 seconds' WHERE session_id = 'a5980000-0000-4000-8000-000000000022' AND staff_id = '00000000-0000-0000-0000-000000000010';
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 3)$$, '42501', 'Not present in this UCAT session', 'DEV-598: an expired presenter cannot supply a cast');
UPDATE public.ucat_live_session_presence SET last_seen_at = now() WHERE session_id = 'a5980000-0000-4000-8000-000000000022' AND staff_id = '00000000-0000-0000-0000-000000000010';
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 3)$$, 'PT409', 'Cast is no longer current', 'DEV-598: a renewed presenter cannot revive an expired cast');
SELECT is(public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000022', 'a5980000-0000-4000-8000-000000000023', (SELECT question_id FROM cast_fixture)), 5::bigint, 'DEV-598: presenting after expiry uses a new generation');
DELETE FROM public.ucat_live_session_presence WHERE session_id = 'a5980000-0000-4000-8000-000000000022' AND staff_id = '00000000-0000-0000-0000-000000000010';
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 5)$$, 'PT409', 'Cast is no longer current', 'DEV-598: presenter departure invalidates the cast');
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010');
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000022', 5)$$, 'PT409', 'Cast is no longer current', 'DEV-598: presenter rejoin cannot revive the old cast');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_cast_projection(uuid,uuid,bigint)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_live_cast_begin(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: browser roles cannot call privileged cast functions');
SELECT * FROM finish();
ROLLBACK;

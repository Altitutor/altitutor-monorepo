
CREATE TEMP TABLE privacy_assets AS
SELECT (SELECT id FROM public.question_sets WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1) AS set_id,
  (SELECT id FROM public.ucat_mocks WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1) AS mock_id,
  (SELECT question.id FROM public.ucat_questions question WHERE question.deleted_at IS NULL AND question.answer_scheme = 'single_choice' AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL AND option.answer_key_value = 'correct') ORDER BY question.id LIMIT 1) AS question_id,
  (SELECT id FROM public.ucat_sections ORDER BY id LIMIT 1) AS section_id;
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1) WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.ucat_live_sessions (session_id, started_at) VALUES ('50000000-0000-0000-0000-000000000005', now()) ON CONFLICT (session_id) DO UPDATE SET started_at = now(), ended_at = NULL;
INSERT INTO public.student_online_product_relationships (student_id, product, started_at) VALUES ('10000000-0000-0000-0000-000000000001', 'UCAT_WEB', now()) ON CONFLICT DO NOTHING;
UPDATE public.student_online_product_relationships SET closed_at = NULL WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'UCAT_WEB';
INSERT INTO public.student_ucat_mock_attempts (id, student_id, ucat_mock_id, live_session_id, completed_at, score_points, total_points, content_snapshot)
SELECT 'b5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001', mock_id, '50000000-0000-0000-0000-000000000005', now(), 1, 2, jsonb_build_object('name', 'Mock', 'setIds', jsonb_build_array(set_id)) FROM privacy_assets;
INSERT INTO public.student_question_set_attempts (id, student_id, question_set_id, student_ucat_mock_attempt_id, live_session_id, completed_at, score_points, total_points, content_snapshot, effective_timing_mode, timing_source)
SELECT ids.id, '10000000-0000-0000-0000-000000000001', a.set_id, ids.mock_id, ids.live_id, now(), 1, 2, jsonb_build_object('name','Set'), 'untimed', 'set_default'
FROM privacy_assets a CROSS JOIN (VALUES
 ('b5980000-0000-4000-8000-000000000102'::uuid, NULL::uuid, '50000000-0000-0000-0000-000000000005'::uuid),
 ('b5980000-0000-4000-8000-000000000103'::uuid, 'b5980000-0000-4000-8000-000000000101'::uuid, '50000000-0000-0000-0000-000000000005'::uuid),
 ('b5980000-0000-4000-8000-000000000104'::uuid, NULL::uuid, NULL::uuid)) ids(id,mock_id,live_id);
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, live_session_id, completed_at, score_points, total_points, stems_snapshot)
SELECT ids.id, '10000000-0000-0000-0000-000000000001', a.section_id, 'verbal-reasoning', ids.live_id, now(), 1, 2,
  jsonb_build_array(snapshot.value->'stem' || jsonb_build_object('questions', jsonb_build_array(snapshot.value->'question' || jsonb_build_object('options', snapshot.value->'answerOptions'))))
FROM privacy_assets a
CROSS JOIN LATERAL (SELECT public.ucat_question_content_snapshot(a.question_id) AS value) snapshot
CROSS JOIN (VALUES ('b5980000-0000-4000-8000-000000000105'::uuid, '50000000-0000-0000-0000-000000000005'::uuid), ('b5980000-0000-4000-8000-000000000106'::uuid, NULL::uuid)) ids(id,live_id);
INSERT INTO public.student_question_attempts (student_id, student_question_set_attempt_id, student_practice_session_id, question_id, live_session_id, is_submitted, score, content_snapshot, answer_snapshot)
SELECT '10000000-0000-0000-0000-000000000001', ids.set_id, ids.practice_id, a.question_id, ids.live_id, true, 1, public.ucat_question_content_snapshot(a.question_id),
  jsonb_build_object('type', 'ucat_response_v1', 'questionId', a.question_id, 'answerScheme', 'single_choice', 'response', jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option.id FROM public.question_answer_options option WHERE option.question_id = a.question_id AND option.deleted_at IS NULL AND option.answer_key_value = 'correct' ORDER BY option.id LIMIT 1)))
FROM privacy_assets a CROSS JOIN (VALUES
 ('b5980000-0000-4000-8000-000000000102'::uuid,NULL::uuid,NULL::uuid),
 ('b5980000-0000-4000-8000-000000000103'::uuid,NULL::uuid,NULL::uuid),
 ('b5980000-0000-4000-8000-000000000104'::uuid,NULL::uuid,NULL::uuid),
 (NULL::uuid,'b5980000-0000-4000-8000-000000000105'::uuid,'50000000-0000-0000-0000-000000000005'::uuid),
 (NULL::uuid,'b5980000-0000-4000-8000-000000000106'::uuid,NULL::uuid)) ids(set_id,practice_id,live_id);

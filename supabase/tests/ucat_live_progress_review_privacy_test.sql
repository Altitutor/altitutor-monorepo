BEGIN;
SELECT no_plan();

CREATE TEMP TABLE privacy_assets AS
SELECT (SELECT id FROM public.question_sets WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1) AS set_id,
  (SELECT id FROM public.ucat_mocks WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1) AS mock_id,
  (SELECT id FROM public.ucat_questions WHERE deleted_at IS NULL ORDER BY id LIMIT 1) AS question_id,
  (SELECT id FROM public.ucat_sections ORDER BY id LIMIT 1) AS section_id;
SELECT ok((SELECT set_id IS NOT NULL AND mock_id IS NOT NULL AND question_id IS NOT NULL AND section_id IS NOT NULL FROM privacy_assets), 'DEV-598: seeded resources support Progress review privacy');
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1) WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.ucat_live_sessions (session_id, started_at) VALUES ('50000000-0000-0000-0000-000000000005', now()) ON CONFLICT (session_id) DO UPDATE SET started_at = now(), ended_at = NULL;
INSERT INTO public.student_online_product_relationships (student_id, product, started_at) VALUES ('10000000-0000-0000-0000-000000000001', 'UCAT_WEB', now()) ON CONFLICT DO NOTHING;
UPDATE public.student_online_product_relationships SET closed_at = NULL WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'UCAT_WEB';
INSERT INTO public.student_ucat_mock_attempts (id, student_id, ucat_mock_id, live_session_id, completed_at, score_points, total_points, content_snapshot)
SELECT 'b5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001', mock_id, '50000000-0000-0000-0000-000000000005', now(), 1, 2, jsonb_build_object('name', 'Mock') FROM privacy_assets;
INSERT INTO public.student_question_set_attempts (id, student_id, question_set_id, student_ucat_mock_attempt_id, live_session_id, completed_at, score_points, total_points, content_snapshot, effective_timing_mode, timing_source)
SELECT ids.id, '10000000-0000-0000-0000-000000000001', a.set_id, ids.mock_id, ids.live_id, now(), 1, 2, jsonb_build_object('name','Set'), 'untimed', 'set_default'
FROM privacy_assets a CROSS JOIN (VALUES
 ('b5980000-0000-4000-8000-000000000102'::uuid, NULL::uuid, '50000000-0000-0000-0000-000000000005'::uuid),
 ('b5980000-0000-4000-8000-000000000103'::uuid, 'b5980000-0000-4000-8000-000000000101'::uuid, '50000000-0000-0000-0000-000000000005'::uuid),
 ('b5980000-0000-4000-8000-000000000104'::uuid, NULL::uuid, NULL::uuid)) ids(id,mock_id,live_id);
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, live_session_id, completed_at, score_points, total_points, stems_snapshot)
SELECT ids.id, '10000000-0000-0000-0000-000000000001', a.section_id, 'verbal-reasoning', ids.live_id, now(), 1, 2, jsonb_build_array(public.ucat_question_content_snapshot(a.question_id))
FROM privacy_assets a CROSS JOIN (VALUES ('b5980000-0000-4000-8000-000000000105'::uuid, '50000000-0000-0000-0000-000000000005'::uuid), ('b5980000-0000-4000-8000-000000000106'::uuid, NULL::uuid)) ids(id,live_id);
INSERT INTO public.student_question_attempts (student_id, student_question_set_attempt_id, student_practice_session_id, question_id, live_session_id, is_submitted, score, content_snapshot)
SELECT '10000000-0000-0000-0000-000000000001', ids.set_id, ids.practice_id, a.question_id, ids.live_id, true, 1, public.ucat_question_content_snapshot(a.question_id)
FROM privacy_assets a CROSS JOIN (VALUES
 ('b5980000-0000-4000-8000-000000000102'::uuid,NULL::uuid,NULL::uuid),
 ('b5980000-0000-4000-8000-000000000103'::uuid,NULL::uuid,NULL::uuid),
 ('b5980000-0000-4000-8000-000000000104'::uuid,NULL::uuid,NULL::uuid),
 (NULL::uuid,'b5980000-0000-4000-8000-000000000105'::uuid,'50000000-0000-0000-0000-000000000005'::uuid),
 (NULL::uuid,'b5980000-0000-4000-8000-000000000106'::uuid,NULL::uuid)) ids(set_id,practice_id,live_id);
SELECT set_config('request.jwt.claims', json_build_object('sub',(SELECT user_id FROM public.students WHERE id='10000000-0000-0000-0000-000000000001'),'role','authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT ok(public.is_ucat_online_student(), 'DEV-598: the student has ordinary Progress access');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_reviews WHERE id='b5980000-0000-4000-8000-000000000102'), 0::bigint, 'DEV-598: live set review is hidden before End');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_question_reviews WHERE student_question_set_attempt_id IN ('b5980000-0000-4000-8000-000000000102','b5980000-0000-4000-8000-000000000103')), 0::bigint, 'DEV-598: live set and mock question reviews are hidden before End');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_mock_reviews WHERE id='b5980000-0000-4000-8000-000000000101'), 0::bigint, 'DEV-598: live mock review is hidden before End');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_mock_set_reviews WHERE student_ucat_mock_attempt_id='b5980000-0000-4000-8000-000000000101'), 0::bigint, 'DEV-598: live mock child review is hidden before End');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_reviews WHERE id='b5980000-0000-4000-8000-000000000105'), 0::bigint, 'DEV-598: live practice review is hidden before End');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_question_reviews WHERE student_practice_session_id='b5980000-0000-4000-8000-000000000105'), 0::bigint, 'DEV-598: live practice question review is hidden before End');
SELECT ok((SELECT content_snapshot IS NULL AND score_points=1 FROM public.vstudent_ucat_my_set_attempts WHERE id='b5980000-0000-4000-8000-000000000102'), 'DEV-598: ordinary set view retains score without the live snapshot');
SELECT ok((SELECT content_snapshot IS NULL AND score_points=1 FROM public.vstudent_ucat_my_mock_attempts WHERE id='b5980000-0000-4000-8000-000000000101'), 'DEV-598: ordinary mock view retains score without the live snapshot');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_my_question_attempts WHERE student_question_set_attempt_id IN ('b5980000-0000-4000-8000-000000000102','b5980000-0000-4000-8000-000000000103') AND content_snapshot IS NULL AND score IS NULL), 2::bigint, 'DEV-598: ordinary question view masks live snapshots and individual correctness even without a question-level session id');
SELECT ok((SELECT stems_snapshot IS NULL AND score_points=1 FROM public.vstudent_ucat_my_practice_sessions WHERE id='b5980000-0000-4000-8000-000000000105'), 'DEV-598: ordinary practice view retains score without the live snapshot');
SELECT ok((SELECT content_snapshot IS NOT NULL FROM public.vstudent_ucat_my_set_attempts WHERE id='b5980000-0000-4000-8000-000000000104'), 'DEV-598: self-study set review remains available');
SELECT ok((SELECT stems_snapshot IS NOT NULL FROM public.vstudent_ucat_my_practice_sessions WHERE id='b5980000-0000-4000-8000-000000000106'), 'DEV-598: self-study practice review remains available');
SELECT ok((SELECT content_snapshot IS NOT NULL FROM public.vstudent_ucat_my_question_attempts WHERE student_question_set_attempt_id='b5980000-0000-4000-8000-000000000104'), 'DEV-598: self-study question review remains available');
RESET ROLE;
UPDATE public.ucat_live_sessions SET ended_at=now() WHERE session_id='50000000-0000-0000-0000-000000000005';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_question_reviews WHERE student_question_set_attempt_id IN ('b5980000-0000-4000-8000-000000000102','b5980000-0000-4000-8000-000000000103')), 2::bigint, 'DEV-598: End restores set and mock question review');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_mock_reviews WHERE id='b5980000-0000-4000-8000-000000000101'), 1::bigint, 'DEV-598: End restores mock review');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_question_reviews WHERE student_practice_session_id='b5980000-0000-4000-8000-000000000105'), 1::bigint, 'DEV-598: End restores practice question review');
SELECT ok((SELECT content_snapshot IS NOT NULL FROM public.vstudent_ucat_my_question_attempts WHERE student_question_set_attempt_id='b5980000-0000-4000-8000-000000000102'), 'DEV-598: End restores ordinary question snapshots');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_reviews WHERE id='b5980000-0000-4000-8000-000000000102'), 0::bigint, 'DEV-598: another student cannot read the ended review');
RESET ROLE;
SELECT ok(NOT has_table_privilege('anon', 'public.vstudent_ucat_live_set_reviews', 'SELECT'), 'DEV-598: anonymous callers cannot read live set review');
SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT no_plan();
UPDATE public.ucat_subscription_config SET free_practice_limit = 1, free_sets_limit = 1, free_mocks_limit = 1;
CREATE TEMP TABLE quota_assets AS
SELECT
  (SELECT m.id FROM public.ucat_mocks m WHERE m.status = 'published' AND m.deleted_at IS NULL AND NOT public.student_has_in_person_ucat_session_resource('10000000-0000-0000-0000-000000000001', 'mock', m.id) ORDER BY m.id LIMIT 1) AS mock_id,
  (SELECT s.id FROM public.question_sets s WHERE s.status = 'published' AND s.deleted_at IS NULL AND NOT public.student_has_in_person_ucat_session_resource('10000000-0000-0000-0000-000000000001', 'question_set', s.id) ORDER BY s.id LIMIT 1) AS set_id,
  (SELECT q.id FROM public.ucat_questions q WHERE q.deleted_at IS NULL AND NOT public.student_has_in_person_ucat_session_resource('10000000-0000-0000-0000-000000000001', 'question', q.id) ORDER BY q.id LIMIT 1) AS question_id,
  (SELECT q.id FROM public.ucat_questions q WHERE q.deleted_at IS NULL AND NOT public.student_has_in_person_ucat_session_resource('10000000-0000-0000-0000-000000000001', 'question', q.id) ORDER BY q.id OFFSET 1 LIMIT 1) AS second_question_id,
  (SELECT id FROM public.ucat_sections ORDER BY id LIMIT 1) AS section_id;
SELECT ok((SELECT mock_id IS NOT NULL AND set_id IS NOT NULL AND question_id IS NOT NULL AND second_question_id IS NOT NULL FROM quota_assets), 'DEV-598: seeded resources permit Free quota checks');
SELECT ok(NOT coalesce(public.is_ucat_online_quota_exempt('10000000-0000-0000-0000-000000000001'), false), 'DEV-598: the seeded student is subject to Free quota');
INSERT INTO public.student_ucat_mock_attempts (id, student_id, ucat_mock_id, live_session_id, completed_at)
SELECT 'b5980000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000001', mock_id, '50000000-0000-0000-0000-000000000005', now() FROM quota_assets;
INSERT INTO public.student_question_set_attempts (id, student_id, question_set_id, live_session_id, completed_at, effective_timing_mode, timing_source)
SELECT 'b5980000-0000-4000-8000-000000000002', '10000000-0000-0000-0000-000000000001', set_id, '50000000-0000-0000-0000-000000000005', now(), 'untimed', 'set_default' FROM quota_assets;
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, live_session_id, completed_at)
SELECT 'b5980000-0000-4000-8000-000000000003', '10000000-0000-0000-0000-000000000001', section_id, 'verbal-reasoning', '50000000-0000-0000-0000-000000000005', now() FROM quota_assets;
INSERT INTO public.student_question_attempts (student_id, student_practice_session_id, question_id, live_session_id, first_seen_at)
SELECT '10000000-0000-0000-0000-000000000001', 'b5980000-0000-4000-8000-000000000003', question_id, '50000000-0000-0000-0000-000000000005', now() FROM quota_assets;
SELECT is(public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'mocks', (SELECT mock_id FROM quota_assets)), NULL::jsonb, 'DEV-598: a live mock does not consume Free mock quota');
SELECT is(public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'sets', (SELECT set_id FROM quota_assets)), NULL::jsonb, 'DEV-598: a live set does not consume Free set quota');
SELECT is(public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'practice', (SELECT second_question_id FROM quota_assets)), NULL::jsonb, 'DEV-598: a live question does not consume Free practice quota');
INSERT INTO public.student_ucat_mock_attempts (id, student_id, ucat_mock_id, completed_at)
SELECT 'b5980000-0000-4000-8000-000000000004', '10000000-0000-0000-0000-000000000001', mock_id, now() FROM quota_assets;
INSERT INTO public.student_question_set_attempts (id, student_id, question_set_id, completed_at, effective_timing_mode, timing_source)
SELECT 'b5980000-0000-4000-8000-000000000005', '10000000-0000-0000-0000-000000000001', set_id, now(), 'untimed', 'set_default' FROM quota_assets;
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, completed_at)
SELECT 'b5980000-0000-4000-8000-000000000006', '10000000-0000-0000-0000-000000000001', section_id, 'verbal-reasoning', now() FROM quota_assets;
INSERT INTO public.student_question_attempts (student_id, student_practice_session_id, question_id, first_seen_at)
SELECT '10000000-0000-0000-0000-000000000001', 'b5980000-0000-4000-8000-000000000006', second_question_id, now() FROM quota_assets;
SELECT is((public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'mocks', (SELECT mock_id FROM quota_assets))->>'used')::integer, 1, 'DEV-598: a self-study mock still consumes Free mock quota');
SELECT is((public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'sets', (SELECT set_id FROM quota_assets))->>'used')::integer, 1, 'DEV-598: a self-study set still consumes Free set quota');
SELECT is((public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'practice', (SELECT question_id FROM quota_assets))->>'used')::integer, 1, 'DEV-598: a live question does not make a new self-study question quota-free');
SELECT is(public.ucat_quota_rejection_for_start('10000000-0000-0000-0000-000000000001', 'practice', (SELECT second_question_id FROM quota_assets)), NULL::jsonb, 'DEV-598: reopening a counted self-study question remains allowed');
SELECT * FROM finish();
ROLLBACK;

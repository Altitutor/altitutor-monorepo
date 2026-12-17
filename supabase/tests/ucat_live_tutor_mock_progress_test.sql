BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002') ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(jsonb_build_object('resource_kind', 'mock', 'resource_id', (SELECT mock.id FROM public.ucat_mocks mock WHERE mock.status = 'published' AND mock.deleted_at IS NULL AND EXISTS (SELECT 1 FROM public.question_sets item JOIN public.question_stems_question_sets member ON member.question_set_id = item.id JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id AND question.deleted_at IS NULL WHERE item.mock_id = mock.id AND item.deleted_at IS NULL) ORDER BY mock.id LIMIT 1))));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_start_mock('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005'), 2::bigint, 'DEV-598: assigned tutor sees both rostered students for the current mock');
SELECT ok((SELECT started_at IS NOT NULL AND completed_at IS NULL AND present AND answered_count = 0 AND score_points IS NULL FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598: started mock is present and unfinished without an invented score');
SELECT ok((SELECT started_at IS NULL AND NOT present AND answered_count = 0 FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000002'), 'DEV-598: the other student remains not started and away');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint, 'DEV-598: an unassigned tutor cannot see mock progress');
RESET ROLE;
UPDATE public.ucat_live_student_mock_attempts attempt SET current_segment = (SELECT (segment.ordinality - 1)::integer FROM jsonb_array_elements(attempt.segments) WITH ORDINALITY segment(value, ordinality) WHERE segment.value->>'type' = 'questions' ORDER BY segment.ordinality LIMIT 1), segment_started_at = clock_timestamp(), segment_deadline_at = clock_timestamp() + interval '10 minutes' WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001';
CREATE TEMP TABLE mock_answer AS SELECT (question.value->>'question_id')::uuid AS question_id, (SELECT (option.value->>'id')::uuid FROM jsonb_array_elements(question.value->'options') option(value) WHERE option.value->>'answer_key_value' = 'correct' LIMIT 1) AS option_id, attempt.current_segment AS segment
FROM public.ucat_live_student_mock_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot) question(value)
WHERE attempt.session_id = '50000000-0000-0000-0000-000000000005' AND attempt.student_id = '10000000-0000-0000-0000-000000000001' AND question.value->>'set_id' = attempt.segments->attempt.current_segment->>'set_id' AND question.value->>'answer_scheme' = 'single_choice' AND EXISTS (SELECT 1 FROM jsonb_array_elements(question.value->'options') option(value) WHERE option.value->>'answer_key_value' = 'correct') LIMIT 1;
SELECT is((SELECT count(*) FROM mock_answer), 1::bigint, 'The seeded mock contains an answerable question');
SELECT public.ucat_live_student_mock_response('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), (SELECT segment FROM mock_answer), (SELECT question_id FROM mock_answer), jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option_id FROM mock_answer)));
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT answered_count FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 1::bigint, 'DEV-598: one saved mock answer appears in the tutor count');
RESET ROLE;
CREATE TEMP TABLE expected_mock_position AS SELECT question.ordinality FROM public.ucat_live_student_mock_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality) WHERE attempt.session_id = '50000000-0000-0000-0000-000000000005' AND attempt.student_id = '10000000-0000-0000-0000-000000000001' AND question.value->>'question_id' = (SELECT question_id::text FROM mock_answer);
GRANT SELECT ON expected_mock_position TO authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT question_position FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), (SELECT ordinality FROM expected_mock_position), 'DEV-598: tutor sees the saved question position in the mock snapshot');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

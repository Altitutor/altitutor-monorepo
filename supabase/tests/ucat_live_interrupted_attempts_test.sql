BEGIN;
SELECT no_plan();
CREATE TEMP TABLE timing_assets AS
SELECT (SELECT id FROM public.question_sets WHERE status = 'published' AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM public.question_stems_question_sets member JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id JOIN public.question_answer_options option ON option.question_id = question.id WHERE member.question_set_id = question_sets.id AND question.deleted_at IS NULL AND question.answer_scheme = 'single_choice' AND option.deleted_at IS NULL) ORDER BY id LIMIT 1) AS set_id,
  (SELECT id FROM public.ucat_mocks WHERE status = 'published' AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM public.question_sets item JOIN public.question_stems_question_sets member ON member.question_set_id = item.id JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id WHERE item.mock_id = ucat_mocks.id AND item.deleted_at IS NULL AND question.deleted_at IS NULL) ORDER BY id LIMIT 1) AS mock_id;
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1) WHERE id = '50000000-0000-0000-0000-000000000005';
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(
  jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT set_id FROM timing_assets)),
  jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT set_id FROM timing_assets)),
  jsonb_build_object('resource_kind', 'mock', 'resource_id', (SELECT mock_id FROM timing_assets)),
  jsonb_build_object('resource_kind', 'mock', 'resource_id', (SELECT mock_id FROM timing_assets))));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005');
UPDATE public.students SET ucat_online_tier_override = 'force_free', timezone = 'UTC'
WHERE id = '10000000-0000-0000-0000-000000000001';
CREATE TEMP TABLE timing_blocks AS SELECT id, position FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005';
CREATE TEMP TABLE initial_projection_count AS SELECT count(*) AS count FROM public.student_ucat_score_projection_evidence WHERE source IN ('set', 'mock') AND student_id = '10000000-0000-0000-0000-000000000001';
CREATE TEMP TABLE initial_practice_count AS SELECT public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'UTC') AS count;
CREATE TEMP TABLE timing_study_slot AS SELECT attempt_id FROM public.ucat_active_exam_attempts WHERE student_id = '10000000-0000-0000-0000-000000000001';
CREATE TEMP TABLE timing_set AS SELECT public.ucat_live_student_start_set('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0)) AS attempt;
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002') ON CONFLICT DO NOTHING;
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000005');
CREATE TEMP TABLE timing_other_set AS SELECT public.ucat_live_student_start_set('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0)) AS attempt;
UPDATE public.ucat_live_student_set_attempts SET deadline_at = clock_timestamp() + interval '10 minutes' WHERE id = ((SELECT attempt->>'id' FROM timing_other_set)::uuid);
CREATE TEMP TABLE timing_set_question AS SELECT (question->>'question_id')::uuid AS id, (question->'options'->0->>'id')::uuid AS option_id FROM public.ucat_live_student_set_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot) question WHERE attempt.id = ((SELECT attempt->>'id' FROM timing_set)::uuid) AND question->>'answer_scheme' = 'single_choice' AND jsonb_array_length(question->'options') > 0 LIMIT 1;
SELECT is((SELECT count(*) FROM timing_set_question), 1::bigint, 'DEV-598: a real seeded set supplies a selectable question');
UPDATE public.ucat_live_student_set_attempts SET started_at = now() - interval '1 day' WHERE id = ((SELECT attempt->>'id' FROM timing_set)::uuid);
SELECT public.ucat_live_student_save_single_choice('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0), (SELECT id FROM timing_set_question), (SELECT option_id FROM timing_set_question));
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_partial_session_attempts WHERE live_session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint,
  'DEV-686: an active block is absent from partial Progress until its first departure');
UPDATE public.ucat_live_student_set_attempts SET deadline_at = clock_timestamp() + interval '10 minutes' WHERE id = ((SELECT attempt->>'id' FROM timing_set)::uuid);
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT is(public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'current_attempt'->>'id', (SELECT attempt->>'id' FROM timing_set), 'DEV-598: returning before expiry resumes the same set attempt');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_partial_session_attempts WHERE live_session_id = '50000000-0000-0000-0000-000000000005' AND NOT review_available), 1::bigint,
  'DEV-686: partial work stays in Progress if the tutor revisits the block');
SELECT is((public.get_student_ucat_progress_summary()->>'hasPartialSessionWork')::boolean, true,
  'DEV-686: partial activity unlocks Progress without a completed question');
SELECT is(public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'current_attempt'->>'interrupted_at', NULL::text, 'DEV-598: returning before expiry does not interrupt the set');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
UPDATE public.ucat_live_student_set_attempts SET inactive_since = clock_timestamp() - interval '2 minutes', deadline_at = clock_timestamp() - interval '1 minute' WHERE id = ((SELECT attempt->>'id' FROM timing_set)::uuid);
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT ok(public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'current_attempt'->>'interrupted_at' IS NOT NULL, 'DEV-598: expiry while away marks the set interrupted');
SELECT is(public.ucat_live_student_state('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000005')->'current_attempt'->>'interrupted_at', NULL::text, 'DEV-598: another student with time remaining can still resume');
SELECT throws_ok($$SELECT public.ucat_live_student_finish_set('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0))$$, 'PT409', 'This set was interrupted by the session', 'DEV-598: an interrupted set cannot be completed on return');
SELECT throws_ok($$SELECT public.ucat_live_student_save_single_choice('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0), (SELECT id FROM timing_set_question), (SELECT option_id FROM timing_set_question))$$, 'PT409', 'The set timer has expired', 'DEV-598: an interrupted set cannot accept another answer');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
CREATE TEMP TABLE active_set AS SELECT public.ucat_live_student_start_set('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1)) AS attempt;
SELECT public.ucat_live_student_save_single_choice('10000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1),
  (SELECT id FROM timing_set_question), (SELECT option_id FROM timing_set_question));
UPDATE public.ucat_live_student_set_attempts SET deadline_at = clock_timestamp() - interval '1 minute' WHERE id = ((SELECT attempt->>'id' FROM active_set)::uuid);
SELECT ok(public.ucat_live_student_finish_set('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1))->>'completed_at' IS NOT NULL, 'DEV-598: a set expiring on its active block completes normally');
INSERT INTO public.student_subscriptions (student_id, subject_id, stripe_subscription_id, status, plan_tier, billing_interval)
SELECT '10000000-0000-0000-0000-000000000001', id, 'sub_dev686_partial_fixture', 'past_due', 'unlimited', 'month'
FROM public.subjects WHERE name = 'UCAT'
ON CONFLICT (student_id, subject_id) DO UPDATE SET status = 'past_due', stripe_subscription_id = 'sub_dev686_partial_fixture';
UPDATE public.students SET ucat_online_tier_override = 'default' WHERE id = '10000000-0000-0000-0000-000000000001';
SELECT is(public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'UTC'), (SELECT count FROM initial_practice_count),
  'DEV-686: changing to paid access does not make previously saved Free answers eligible');
SELECT public.ucat_live_student_record_score(
  '10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM timing_blocks WHERE position = 1), 0,
  (SELECT jsonb_array_length(marking_snapshot) FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM active_set)::uuid)),
  (SELECT jsonb_object_agg(question->>'question_id', 0)
    FROM public.ucat_live_student_set_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot) question
    WHERE attempt.id = ((SELECT attempt->>'id' FROM active_set)::uuid)), NULL, NULL
);
SELECT is(public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'UTC'), (SELECT count FROM initial_practice_count),
  'DEV-686: publishing after a same-day upgrade does not make a Free answer eligible');
UPDATE initial_projection_count SET count = (
  SELECT count(*) FROM public.student_ucat_score_projection_evidence WHERE source IN ('set', 'mock')
    AND student_id = '10000000-0000-0000-0000-000000000001'
);
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
CREATE TEMP TABLE timing_mock AS SELECT public.ucat_live_student_start_mock('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2)) AS attempt;
UPDATE public.ucat_live_student_mock_attempts SET current_segment = (SELECT ordinality - 1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value, ordinality) WHERE value->>'type' = 'questions' ORDER BY ordinality LIMIT 1), segment_deadline_at = clock_timestamp() + interval '10 minutes' WHERE id = ((SELECT attempt->>'id' FROM timing_mock)::uuid);
CREATE TEMP TABLE timing_mock_question AS SELECT (question->>'question_id')::uuid AS id, (question->'options'->0->>'id')::uuid AS option_id, attempt.current_segment AS segment FROM public.ucat_live_student_mock_attempts attempt CROSS JOIN LATERAL jsonb_array_elements(attempt.marking_snapshot) question WHERE attempt.id = ((SELECT attempt->>'id' FROM timing_mock)::uuid) AND question->>'set_id' = attempt.segments->attempt.current_segment->>'set_id' AND question->>'answer_scheme' = 'single_choice' AND jsonb_array_length(question->'options') > 0 LIMIT 1;
SELECT is((SELECT count(*) FROM timing_mock_question), 1::bigint, 'DEV-598: a real seeded mock supplies a selectable question');
UPDATE public.ucat_live_student_mock_attempts SET started_at = now() - interval '1 day' WHERE id = ((SELECT attempt->>'id' FROM timing_mock)::uuid);
SELECT public.ucat_live_student_mock_response('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2), (SELECT segment FROM timing_mock_question), (SELECT id FROM timing_mock_question), jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option_id FROM timing_mock_question)));
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
UPDATE public.ucat_live_student_mock_attempts SET inactive_since = clock_timestamp() - interval '2 minutes', segment_deadline_at = clock_timestamp() - interval '1 minute' WHERE id = ((SELECT attempt->>'id' FROM timing_mock)::uuid);
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT is(public.ucat_live_student_mock_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2))->>'id', (SELECT attempt->>'id' FROM timing_mock), 'DEV-598: returning before final expiry resumes the same mock');
SELECT ok((public.ucat_live_student_mock_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2))->>'current_segment')::integer > (SELECT segment FROM timing_mock_question), 'DEV-598: an elapsed mock section catches up when the whole mock has time left');
SELECT is(public.ucat_live_student_mock_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2))->>'interrupted_at', NULL::text, 'DEV-598: returning before final expiry does not interrupt the mock');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
UPDATE public.ucat_live_student_mock_attempts SET inactive_since = clock_timestamp() - interval '24 hours', segment_deadline_at = clock_timestamp() - interval '12 hours' WHERE id = ((SELECT attempt->>'id' FROM timing_mock)::uuid);
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT ok(public.ucat_live_student_mock_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2))->>'interrupted_at' IS NOT NULL, 'DEV-598: expiry while away marks the mock interrupted');
SELECT throws_ok($$SELECT public.ucat_live_student_mock_transition('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2), NULL, true)$$, 'PT409', 'This mock was interrupted by the session', 'DEV-598: an interrupted mock cannot advance to completion');
SELECT throws_ok($$SELECT public.ucat_live_student_mock_response('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2), (SELECT segment FROM timing_mock_question), (SELECT id FROM timing_mock_question), jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option_id FROM timing_mock_question)))$$, 'PT409', 'Mock segment changed', 'DEV-598: an interrupted mock cannot accept another answer');
SELECT throws_ok($$SELECT public.ucat_live_student_mock_marking('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2))$$, 'PT409', 'This mock is not complete', 'DEV-598: an interrupted mock cannot be scored for Progress');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 3), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
CREATE TEMP TABLE active_mock AS SELECT public.ucat_live_student_start_mock('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 3)) AS attempt;
UPDATE public.ucat_live_student_mock_attempts SET current_segment = jsonb_array_length(segments) - 1, segment_deadline_at = clock_timestamp() - interval '1 minute' WHERE id = ((SELECT attempt->>'id' FROM active_mock)::uuid);
SELECT ok(public.ucat_live_student_mock_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 3))->>'completed_at' IS NOT NULL, 'DEV-598: a mock expiring on its active block completes normally');
SELECT is((SELECT array_agg(attempt_id ORDER BY attempt_id) FROM public.ucat_active_exam_attempts WHERE student_id = '10000000-0000-0000-0000-000000000001'), (SELECT array_agg(attempt_id ORDER BY attempt_id) FROM timing_study_slot), 'DEV-598: interrupted live work leaves the self-study slot unchanged');
SELECT public.ucat_live_append_placement(
  '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  jsonb_build_object('resource_kind', 'question', 'resource_id', (SELECT id FROM timing_set_question))
);
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, content, question_id)
VALUES ('a6860000-0000-4000-8000-000000000101', 'f2000000-0000-4000-8000-000000000001', 'question', 10001, '{}'::jsonb, (SELECT id FROM timing_set_question));
SELECT public.ucat_live_append_placement(
  '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  jsonb_build_object('resource_kind', 'learning-module', 'resource_id', 'f2000000-0000-4000-8000-000000000001')
);
CREATE TEMP TABLE question_blocks AS
SELECT id, position FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position IN (4, 5);
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 4), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 4));
SELECT public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 4), (SELECT id FROM timing_set_question),
  jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option_id FROM timing_set_question)));
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 5), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 5), 'a6860000-0000-4000-8000-000000000101');
SELECT public.ucat_live_student_module_save_question_response('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 5), 'a6860000-0000-4000-8000-000000000101', (SELECT id FROM timing_set_question),
  jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option_id FROM timing_set_question)));

SELECT is(public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'UTC'), (SELECT count + 3 FROM initial_practice_count), 'DEV-686: paid recovery answers qualify on the day answered, including a mock started the previous day');
SELECT public.ucat_live_append_placement(
  '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  jsonb_build_object('resource_kind', 'question', 'resource_id', (SELECT id FROM timing_set_question))
);
CREATE TEMP TABLE midnight_block AS
SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 6;
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM midnight_block), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
CREATE TEMP TABLE midnight_question AS
SELECT (public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000005', (SELECT id FROM midnight_block))->>'id')::uuid AS id;
UPDATE public.ucat_live_student_question_attempts SET started_at = now() - interval '1 day'
WHERE id = (SELECT id FROM midnight_question);
SELECT public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM midnight_block), (SELECT id FROM timing_set_question),
  jsonb_build_object('kind', 'single_select', 'selectedOptionId', (SELECT option_id FROM timing_set_question)));
SELECT public.ucat_live_student_finish_questions('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM midnight_block));
SELECT public.ucat_live_student_score_questions('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM midnight_block), 0, 1, jsonb_build_object((SELECT id::text FROM timing_set_question), 0));
SELECT is(public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'UTC'), (SELECT count + 4 FROM initial_practice_count),
  'DEV-686: publishing an answer preserves the day it was saved and does not double-count it');
SELECT is(public.count_submitted_attempts_for_practice_subscription(
  '10000000-0000-0000-0000-000000000001', 'UTC', 'sub_dev686_partial_fixture'
), (SELECT count + 4 FROM initial_practice_count), 'DEV-686: the currently eligible subscription can use its exact daily count');
SELECT is(public.count_submitted_attempts_for_practice_subscription(
  '10000000-0000-0000-0000-000000000001', 'UTC', 'sub_replaced_fixture'
), NULL::bigint, 'DEV-686: a different Stripe subscription cannot use the current subscription daily count');
SELECT ok(NOT has_function_privilege('authenticated', 'public.count_submitted_attempts_for_practice_subscription(uuid,text,text)', 'EXECUTE'),
  'DEV-686: the subscription-bound count stays service-only');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  (SELECT id FROM question_blocks WHERE position = 5), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
UPDATE public.ucat_subscription_config SET min_questions_per_day = (SELECT (count + 4)::integer FROM initial_practice_count);
SELECT is(public.ucat_live_practice_day_candidate('10000000-0000-0000-0000-000000000001'), '10000000-0000-0000-0000-000000000001'::uuid, 'DEV-686: a student in paid recovery with enough saved answers qualifies before Finish');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_practice_day_candidate(uuid)', 'EXECUTE'), 'DEV-686: practice-day qualification lookup stays service-only');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT results_eq(
  $$SELECT source, partial_answered_count, partial_review_available
    FROM public.vstudent_ucat_progress_attempt_activity
    WHERE partial_live_session_id = '50000000-0000-0000-0000-000000000005'
    ORDER BY source$$,
  $$VALUES ('mock'::text, 1::integer, false), ('practice'::text, 1::integer, false), ('practice'::text, 1::integer, false), ('set'::text, 1::integer, false)$$,
  'DEV-686: Progress keeps previously departed blocks visible when revisited while answer review stays locked'
);
RESET ROLE;
SELECT ok((SELECT bool_and(partial.activity_at = block.last_departed_at)
  FROM public.vstudent_ucat_partial_session_attempts partial
  JOIN public.ucat_live_session_blocks block ON block.id = partial.block_id
  WHERE partial.live_session_id = '50000000-0000-0000-0000-000000000005'
), 'DEV-686: Progress dates partial work by when the tutor moved off the block');
SELECT throws_ok(
  $$SELECT public.ucat_live_student_set_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005',
    (SELECT id FROM timing_blocks WHERE position = 0))$$,
  'PT409', 'This session has not ended', 'DEV-686: moving off a block does not reveal the answers'
);
SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'));
SELECT ok(jsonb_path_exists(public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005'), '$[*] ? (@.resource_kind == "set" && @.completed == false && @.answered == 1)'), 'DEV-598: Session review labels the interrupted set partial');
SELECT is(jsonb_array_length(public.ucat_live_student_set_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 0))->'questions'), 1, 'DEV-598: interrupted set review includes only the answered question');
SELECT ok(jsonb_path_exists(public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005'), '$[*] ? (@.resource_kind == "mock" && @.completed == false && @.answered == 1)'), 'DEV-598: Session review labels the interrupted mock partial');
SELECT is(jsonb_array_length(public.ucat_live_student_mock_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT id FROM timing_blocks WHERE position = 2))->'questions'), 1, 'DEV-598: interrupted mock review includes only the answered question');
SET LOCAL ROLE authenticated;
SELECT results_eq(
  $$SELECT source, partial_answered_count
    FROM public.vstudent_ucat_progress_attempt_activity
    WHERE partial_live_session_id = '50000000-0000-0000-0000-000000000005'
      AND completed_at IS NULL AND scaled_score IS NULL AND partial_review_available
    ORDER BY source$$,
  $$VALUES ('mock'::text, 1::integer), ('practice'::text, 1::integer), ('practice'::text, 1::integer), ('set'::text, 1::integer)$$,
  'DEV-686: Progress lists only answered partial work with no completed score');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.student_ucat_score_projection_evidence WHERE source IN ('set', 'mock') AND student_id = '10000000-0000-0000-0000-000000000001'), (SELECT count FROM initial_projection_count), 'DEV-686: unfinished timed attempts do not become projection evidence');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.vstudent_ucat_partial_session_attempts WHERE live_session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint, 'DEV-686: another student cannot read the partial attempts');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

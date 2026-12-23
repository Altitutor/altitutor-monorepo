BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001') ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(
  jsonb_build_object('resource_kind', 'learning-module', 'resource_id', 'f2000000-0000-4000-8000-000000000001'),
  jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM public.question_sets WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),
  jsonb_build_object('resource_kind', 'question', 'resource_id', 'b6fca339-3b3c-21de-c209-df157db4c55d'),
  jsonb_build_object('resource_kind', 'stem', 'resource_id', '07d386eb-c1d1-b7b7-1703-9c66ed66f307'),
  jsonb_build_object('resource_kind', 'skill-trainer', 'resource_id', 'a1000001-0000-4000-8000-000000000001'),
  jsonb_build_object('resource_kind', 'mock', 'resource_id', (SELECT id FROM public.ucat_mocks WHERE status = 'published' AND deleted_at IS NULL ORDER BY id LIMIT 1))
));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT throws_ok($$SELECT public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: a rostered student without room presence cannot read block labels');
INSERT INTO public.ucat_live_student_presence (session_id, student_id, last_seen_at) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', now() - interval '1 minute');
SELECT throws_ok($$SELECT public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: stale presence cannot read block labels');
UPDATE public.ucat_live_student_presence SET last_seen_at = now() WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001';
SELECT is(jsonb_array_length(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')), 6, 'DEV-598: the list contains all six attached blocks');
SELECT is(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->0->>'label', 'Reading comprehension foundations', 'DEV-598: the first block has its Learning module name');
SELECT is((SELECT public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->1->>'label'), (SELECT public.ucat_question_set_catalog_name(resource_id) FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 1), 'DEV-598: the second block has its set catalog name');
SELECT is(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->2->>'label', 'Development fixture for Reading Comprehension, item 44.', 'DEV-598: the question block uses its question text');
SELECT is(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->3->>'label', 'Development fixture for Reading Comprehension, item 44.', 'DEV-598: the stem block uses its stem text');
SELECT is(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->4->>'label', (SELECT name FROM public.ucat_skill_trainers WHERE id = 'a1000001-0000-4000-8000-000000000001'), 'DEV-598: the trainer block uses its trainer name');
SELECT is(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->5->>'label', (SELECT public.ucat_mock_catalog_name(resource_id) FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 5), 'DEV-598: the mock block uses its catalog name');
SELECT ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')) item WHERE item - 'id' - 'label' <> '{}'::jsonb), 'DEV-598: list records contain only block identity and label');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_block_labels(uuid,uuid)', 'EXECUTE'), 'DEV-598: authenticated clients cannot supply an actor directly');
SELECT ok(has_function_privilege('service_role', 'public.ucat_live_student_block_labels(uuid,uuid)', 'EXECUTE'), 'DEV-598: the guarded server can read block labels');
DELETE FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_live_student_block_labels('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: removing the roster assignment denies block labels despite fresh presence');
SELECT * FROM finish();
ROLLBACK;

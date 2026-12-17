BEGIN;
SELECT no_plan();
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001') ON CONFLICT DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.ucat_skill_trainer_items (id, skill_trainer_id, content, is_active, approval_status) VALUES ('b1000001-0000-4000-8000-000000000011', 'a1000001-0000-4000-8000-000000000001', '{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The hospital opened a new wing."}]}]},"keywords":[{"id":"kw1","text":"hospital","target_sentence_index":0}]}'::jsonb, true, 'approved') ON CONFLICT (id) DO UPDATE SET is_active = true, approval_status = 'approved';
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(jsonb_build_object('resource_kind', 'skill-trainer', 'resource_id', 'a1000001-0000-4000-8000-000000000001'), jsonb_build_object('resource_kind', 'learning-module', 'resource_id', 'f2000000-0000-4000-8000-000000000001')));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
INSERT INTO public.ucat_live_student_trainer_attempts (session_id, block_id, student_id, state)
SELECT session_id, id, '10000000-0000-0000-0000-000000000001', jsonb_build_object('isCompleted', false, 'attempt', jsonb_build_object('started_at', now(), 'ends_at', now() + interval '1 minute', 'completed_at', NULL))
FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND resource_kind = 'skill-trainer';
INSERT INTO public.ucat_live_student_module_trainer_attempts (session_id, block_id, module_block_id, student_id, state)
SELECT block.session_id, queue.block_id, queue.module_block_id, '10000000-0000-0000-0000-000000000001', jsonb_build_object('isCompleted', false, 'attempt', jsonb_build_object('started_at', now(), 'ends_at', now() + interval '1 minute', 'completed_at', NULL))
FROM public.ucat_live_module_trainer_queues queue JOIN public.ucat_live_session_blocks block ON block.id = queue.block_id WHERE block.session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('10000000-0000-0000-0000-000000000001') WHERE id IN (SELECT id FROM public.ucat_live_student_trainer_attempts UNION ALL SELECT id FROM public.ucat_live_student_module_trainer_attempts)), 0::bigint, 'DEV-598: incomplete live trainers do not count as completed preparation');
UPDATE public.ucat_live_student_trainer_attempts SET state = jsonb_set(jsonb_set(state, '{isCompleted}', 'true'::jsonb), '{attempt,completed_at}', to_jsonb(now())) WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT is((SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('10000000-0000-0000-0000-000000000001') activity JOIN public.ucat_live_student_trainer_attempts attempt ON attempt.id = activity.id WHERE activity.skill_trainer_id = 'a1000001-0000-4000-8000-000000000001' AND activity.completed_at IS NOT NULL), 1::bigint, 'DEV-598: a completed direct live trainer is eligible');
SELECT ok(EXISTS (SELECT 1 FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001' AND 'activity_completed' = ANY(requested_reasons)), 'DEV-598: completing a direct trainer queues preparation');
DELETE FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001';
UPDATE public.ucat_live_student_trainer_attempts SET state = jsonb_set(state, '{attempt,score}', '5'::jsonb) WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT ok(NOT EXISTS (SELECT 1 FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598: saving an already completed trainer does not queue completion twice');
UPDATE public.ucat_live_student_module_trainer_attempts SET state = jsonb_set(jsonb_set(state, '{isCompleted}', 'true'::jsonb), '{attempt,completed_at}', to_jsonb(now())) WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT is((SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('10000000-0000-0000-0000-000000000001') activity JOIN public.ucat_live_student_module_trainer_attempts attempt ON attempt.id = activity.id WHERE activity.skill_trainer_id = 'a1000001-0000-4000-8000-000000000001' AND activity.completed_at IS NOT NULL), 1::bigint, 'DEV-598: a completed embedded live trainer is eligible');
SELECT ok(EXISTS (SELECT 1 FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001' AND 'activity_completed' = ANY(requested_reasons)), 'DEV-598: completing an embedded trainer queues preparation');
SELECT is((SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('10000000-0000-0000-0000-000000000002') WHERE id IN (SELECT id FROM public.ucat_live_student_trainer_attempts UNION ALL SELECT id FROM public.ucat_live_student_module_trainer_attempts)), 0::bigint, 'DEV-598: another student cannot receive these trainer activities');
INSERT INTO public.student_skill_trainer_attempts (id, student_id, skill_trainer_id, ends_at, completed_at) VALUES ('a5980000-0000-4000-8000-000000000834', '10000000-0000-0000-0000-000000000001', 'a1000001-0000-4000-8000-000000000001', now(), now());
SELECT is((SELECT count(*) FROM public.ucat_preparation_skill_trainer_activities('10000000-0000-0000-0000-000000000001') WHERE id = 'a5980000-0000-4000-8000-000000000834'), 1::bigint, 'DEV-598: existing completed self-study trainers remain eligible');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_preparation_skill_trainer_activities(uuid)', 'EXECUTE'), 'DEV-598: authenticated clients cannot request another student’s preparation');
SELECT ok(has_function_privilege('service_role', 'public.ucat_preparation_skill_trainer_activities(uuid)', 'EXECUTE'), 'DEV-598: the preparation worker can read the projection');
SELECT * FROM finish();
ROLLBACK;

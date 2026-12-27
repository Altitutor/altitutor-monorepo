BEGIN;
SELECT no_plan();

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT'), status = 'ACTIVE', calendar_tombstone_until = NULL
WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'),
       ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002')
ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005';
DELETE FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';

INSERT INTO public.ucat_learning_modules (id, kind, title, index, status)
VALUES ('a5980000-0000-4000-8000-000000000201', 'lesson', 'Learning module result fixture', 10001, 'published'),
       ('a5980000-0000-4000-8000-000000000202', 'lesson', 'Read-only lesson result fixture', 10002, 'published');
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, question_id)
VALUES ('a5980000-0000-4000-8000-000000000101', 'a5980000-0000-4000-8000-000000000201', 'question', 0, 'b6fca339-3b3c-21de-c209-df157db4c55d'),
       ('a5980000-0000-4000-8000-000000000104', 'a5980000-0000-4000-8000-000000000201', 'question', 3, 'b6fca339-3b3c-21de-c209-df157db4c55d');
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, content)
VALUES ('a5980000-0000-4000-8000-000000000102', 'a5980000-0000-4000-8000-000000000201', 'text', 1, '{"text":"Private worked solution"}'),
       ('a5980000-0000-4000-8000-000000000105', 'a5980000-0000-4000-8000-000000000202', 'text', 0, '{"text":"Reading only"}');
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, skill_trainer_id)
VALUES ('a5980000-0000-4000-8000-000000000103', 'a5980000-0000-4000-8000-000000000201', 'skill_trainer', 2, 'a1000001-0000-4000-8000-000000000001');

INSERT INTO public.ucat_skill_trainer_items (id, skill_trainer_id, content, is_active, approval_status)
VALUES ('b1000001-0000-4000-8000-000000000011', 'a1000001-0000-4000-8000-000000000001',
  '{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The hospital opened a new wing."}]}]},"keywords":[{"id":"kw1","text":"hospital","target_sentence_index":0}]}'::jsonb,
  true, 'approved') ON CONFLICT (id) DO UPDATE SET is_active = true, approval_status = 'approved';

SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  '[{"resource_kind":"learning-module","resource_id":"a5980000-0000-4000-8000-000000000201"},
    {"resource_kind":"learning-module","resource_id":"a5980000-0000-4000-8000-000000000202"},
    {"resource_kind":"learning-module","resource_id":"a5980000-0000-4000-8000-000000000201"}]'::jsonb);
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_join(student_id, '50000000-0000-0000-0000-000000000005')
FROM (VALUES ('10000000-0000-0000-0000-000000000001'::uuid), ('10000000-0000-0000-0000-000000000002'::uuid)) student(student_id);

CREATE TEMP VIEW module_state AS
SELECT public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', session_id, active_block_id) state
FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
CREATE TEMP TABLE module_blocks AS
SELECT id, session_id, position FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005';

SELECT is((SELECT state->>'activityCount' FROM module_state), '3', 'whole module counts eligible embedded exercises');
SELECT is((SELECT state->>'completeCount' FROM module_state), '0', 'new learning module starts incomplete');
SELECT is((SELECT state->'completion' FROM module_state), 'null'::jsonb, 'new learning module has no result');
SELECT throws_ok($$SELECT public.ucat_live_student_finish_module('10000000-0000-0000-0000-000000000001', session_id, id)
  FROM module_blocks WHERE position = 0$$, 'PT409', 'Complete the activities before finishing this learning module', 'incomplete module cannot be finished via API');

SELECT public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001', block.session_id, block.id, item.id)
FROM module_blocks block CROSS JOIN public.ucat_learning_module_blocks item
WHERE block.position = 0 AND item.id IN ('a5980000-0000-4000-8000-000000000101', 'a5980000-0000-4000-8000-000000000104');
SELECT public.ucat_live_student_module_trainer_start('10000000-0000-0000-0000-000000000001', session_id, id,
  'a5980000-0000-4000-8000-000000000103', '{"attempt":{"score":7,"ends_at":"2099-01-01T00:00:00Z"},"isCompleted":false}')
FROM module_blocks WHERE position = 0;

UPDATE public.ucat_live_student_question_attempts SET completed_at = now(), total_points = 1,
  score_points = CASE WHEN module_block_id = 'a5980000-0000-4000-8000-000000000101' THEN 1 ELSE 0 END
WHERE block_id = (SELECT id FROM module_blocks WHERE position = 0);
SELECT is((SELECT state->>'completeCount' FROM module_state), '2', 'uncompleted trainer does not make the module ready');
SELECT is((SELECT state->'completion' FROM module_state), 'null'::jsonb, 'prior completed question scores do not expose a whole-module result');
SELECT public.ucat_live_student_module_trainer_save('10000000-0000-0000-0000-000000000001', session_id, id,
  'a5980000-0000-4000-8000-000000000103', 0, '{"attempt":{"score":17},"isCompleted":true}')
FROM module_blocks WHERE position = 0;
SELECT is((SELECT state->>'completeCount' FROM module_state), '3', 'all activities complete');
SELECT is((SELECT public.ucat_live_student_finish_module('10000000-0000-0000-0000-000000000001', session_id, id)
  FROM module_blocks WHERE position = 0), '{"score_points":1,"total_points":2,"trainer_points":17}'::jsonb, 'final aggregate uses separate raw scoring scales');
SELECT is((SELECT state->'completion' FROM module_state), '{"score_points":1,"total_points":2,"trainer_points":17}'::jsonb, 'subsequent fetch restores the final result');
SELECT is((SELECT public.ucat_live_student_finish_module('10000000-0000-0000-0000-000000000001', session_id, id)
  FROM module_blocks WHERE position = 0), '{"score_points":1,"total_points":2,"trainer_points":17}'::jsonb, 'retrying finalization restores the same score');
SELECT is((SELECT state #> '{blocks,1,content}' FROM module_state), 'null'::jsonb, 'finishing does not reveal worked solutions');
SELECT is((SELECT public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000002', session_id, id)->'completion'
  FROM module_blocks WHERE position = 0), 'null'::jsonb, 'one student does not inherit another student result');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_finish_module(uuid,uuid,uuid)', 'EXECUTE'), 'students must use the authenticated API for finalization');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT jsonb_build_array(score, total, trainer_points) FROM public.vtutor_ucat_live_module_results
  WHERE session_id = '50000000-0000-0000-0000-000000000005' AND NOT ended AND position = 0),
  '[1,2,17]'::jsonb, 'assigned tutor can see the final module score during live teaching');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_results
  WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'unassigned tutor cannot read module results');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_results
  WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'student cannot read the tutor module results projection');
RESET ROLE;

SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', block.session_id, block.id, live.revision)
FROM module_blocks block JOIN public.ucat_live_sessions live USING (session_id) WHERE block.position = 1;
SELECT throws_ok($$SELECT public.ucat_live_student_finish_module('10000000-0000-0000-0000-000000000001', session_id, id)
  FROM module_blocks WHERE position = 0$$, 'PT409', 'Live learning module unavailable', 'a superseded live block cannot be finalized');
SELECT is((SELECT public.ucat_live_student_finish_module('10000000-0000-0000-0000-000000000001', session_id, id)
  FROM module_blocks WHERE position = 1), '{"score_points":null,"total_points":null,"trainer_points":null}'::jsonb, 'read-only module can be finished without a score');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', block.session_id, block.id, live.revision)
FROM module_blocks block JOIN public.ucat_live_sessions live USING (session_id) WHERE block.position = 2;
SELECT is((SELECT state->'completion' FROM module_state), 'null'::jsonb, 'repeating the same module starts a separate occurrence');

SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', session_id, revision)
FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT total FROM public.vtutor_ucat_live_module_results
  WHERE session_id = '50000000-0000-0000-0000-000000000005' AND ended AND position = 0),
  2::numeric, 'assigned tutor can see the completed module in session review');
SELECT is((SELECT completed FROM public.vtutor_ucat_live_module_results
  WHERE session_id = '50000000-0000-0000-0000-000000000005' AND ended AND position = 1),
  true, 'session review retains reading-only completion without score or embedded work');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_student_work
  WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 0),
  3::bigint, 'the module result preserves access to embedded exercise work');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;

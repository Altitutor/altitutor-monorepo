CREATE VIEW public.vtutor_ucat_live_module_active_work WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, attempt.module_block_id,
  CASE WHEN attempt.module_question_kind = 'question_stem' THEN 'stem' ELSE 'question' END AS resource_kind,
  'Lesson question'::text AS label, attempt.completed_at IS NOT NULL AS completed,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points ELSE NULL END AS score,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.total_points ELSE NULL END AS total,
  NULL::integer AS items_completed
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'learning-module'
JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id AND attempt.module_block_id IS NOT NULL
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, block.position, attempt.module_block_id, 'skill-trainer'::text,
  COALESCE(trainer.name, 'Lesson trainer'), COALESCE((attempt.state->>'isCompleted')::boolean, false),
  (attempt.state->'attempt'->>'score')::numeric, NULL::numeric,
  (attempt.state#>>'{attempt,current_item_index}')::integer
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'learning-module'
JOIN public.ucat_live_student_module_trainer_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = attempt.block_id AND queue.module_block_id = attempt.module_block_id
LEFT JOIN public.ucat_skill_trainers trainer ON trainer.id = queue.trainer_id;
REVOKE ALL ON public.vtutor_ucat_live_module_active_work FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_module_active_work TO authenticated, service_role;

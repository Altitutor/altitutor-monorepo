CREATE VIEW public.vtutor_ucat_live_module_results WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, block.resource_kind,
  COALESCE(NULLIF(btrim(module.title), ''), 'Learning module') AS label,
  true AS completed, completion.score_points AS score, completion.total_points AS total,
  completion.trainer_points, live.ended_at IS NOT NULL AS ended
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id
JOIN public.ucat_live_session_blocks block ON block.session_id = roster.session_id AND block.resource_kind = 'learning-module'
JOIN public.ucat_live_student_module_completions completion ON completion.block_id = block.id AND completion.student_id = roster.student_id
LEFT JOIN public.ucat_learning_modules module ON module.id = block.resource_id;

REVOKE ALL ON public.vtutor_ucat_live_module_results FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_module_results TO authenticated, service_role;

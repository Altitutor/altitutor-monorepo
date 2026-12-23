CREATE OR REPLACE VIEW public.vtutor_ucat_live_session_review WITH (security_barrier = true) AS
SELECT work.*
FROM public.vtutor_ucat_live_student_work work
JOIN public.ucat_live_sessions live ON live.session_id = work.session_id AND live.ended_at IS NOT NULL
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, block.resource_kind,
  COALESCE(NULLIF(btrim(CASE block.resource_kind
    WHEN 'learning-module' THEN (SELECT module.title FROM public.ucat_learning_modules module WHERE module.id = block.resource_id)
    WHEN 'skill-trainer' THEN (SELECT trainer.name FROM public.ucat_skill_trainers trainer WHERE trainer.id = block.resource_id)
    WHEN 'set' THEN public.ucat_question_set_catalog_name(block.resource_id)
    WHEN 'mock' THEN public.ucat_mock_catalog_name(block.resource_id)
    WHEN 'question' THEN (SELECT left(jsonb_path_query_first(question.question_text, '$.**.text') #>> '{}', 120) FROM public.ucat_questions question WHERE question.id = block.resource_id)
    WHEN 'stem' THEN (SELECT left(jsonb_path_query_first(stem.stem_text, '$.**.text') #>> '{}', 120) FROM public.question_stems stem WHERE stem.id = block.resource_id)
  END), ''), CASE block.resource_kind
    WHEN 'learning-module' THEN 'Learning module'
    WHEN 'skill-trainer' THEN 'Skill trainer'
    WHEN 'set' THEN 'Set'
    WHEN 'mock' THEN 'Mock'
    WHEN 'question' THEN 'Question'
    ELSE 'Question stem'
  END) AS label,
  NULL::boolean AS completed, NULL::numeric AS score, NULL::numeric AS total
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NOT NULL
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.vtutor_ucat_live_student_work work
  WHERE work.session_id = roster.session_id AND work.student_id = roster.student_id AND work.block_id = block.id
) AND NOT EXISTS (
  SELECT 1 FROM public.vtutor_ucat_live_module_student_work nested
  WHERE nested.session_id = roster.session_id AND nested.student_id = roster.student_id AND nested.block_id = block.id
);

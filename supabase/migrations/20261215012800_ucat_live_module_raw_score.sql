CREATE OR REPLACE FUNCTION public.ucat_live_student_module_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT jsonb_build_object(
    'title', module.title,
    'description', module.description,
    'blocks', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', item.id,
      'learning_module_id', item.learning_module_id,
      'block_type', item.block_type,
      'index', item.index,
      'require_completion_before_next', item.require_completion_before_next,
      'content', CASE WHEN item.block_type IN ('video', 'file') OR (item.block_type = 'text' AND item.previous_type NOT IN ('question', 'question_stem')) OR (item.block_type = 'text' AND item.previous_type IS NULL) THEN item.content ELSE NULL END,
      'question_stem_id', item.question_stem_id,
      'question_id', item.question_id,
      'file_id', item.file_id,
      'skill_trainer_id', item.skill_trainer_id
    ) ORDER BY item.index, item.id)
    FROM (SELECT source.*, lag(source.block_type) OVER (ORDER BY source.index, source.id) AS previous_type
      FROM public.ucat_learning_module_blocks source
      WHERE source.learning_module_id = module.id AND source.deleted_at IS NULL) item), '[]'::jsonb)
  ) INTO result
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_learning_modules module ON module.id = block.resource_id
  WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
    AND block.id = p_block_id AND block.resource_kind = 'learning-module'
    AND module.kind = 'lesson' AND module.deleted_at IS NULL;
  IF result IS NULL THEN
    RAISE EXCEPTION 'Live learning module unavailable' USING ERRCODE = 'PT409';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_content(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_content(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ucat_live_student_module_questions_feedback(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE feedback jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT jsonb_build_object('score_points', attempt.score_points, 'total_points', attempt.total_points) INTO feedback
  FROM public.students student
  JOIN public.ucat_live_sessions live ON live.session_id = p_session_id AND live.active_block_id = p_block_id AND live.ended_at IS NULL
  JOIN public.ucat_live_student_question_attempts attempt ON attempt.student_id = student.id AND attempt.session_id = p_session_id
    AND attempt.block_id = p_block_id AND attempt.module_block_id = p_module_block_id AND attempt.completed_at IS NOT NULL AND attempt.score_points IS NOT NULL
  WHERE student.user_id = p_actor_user_id;
  IF feedback IS NULL THEN RAISE EXCEPTION 'This lesson question is not complete' USING ERRCODE = 'PT409'; END IF;
  RETURN feedback;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_feedback(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_feedback(uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE VIEW public.vstudent_ucat_live_practice_reviews
WITH (security_barrier = true)
AS
SELECT practice.id, practice.ucat_section_id, section.name AS section_name,
  practice.section_key, practice.score_points, practice.total_points,
  practice.question_count, practice.started_at, practice.completed_at, practice.stems_snapshot
FROM public.student_practice_sessions practice
JOIN public.students student ON student.id = practice.student_id
JOIN public.ucat_sections section ON section.id = practice.ucat_section_id
WHERE student.user_id = (SELECT auth.uid())
  AND practice.live_session_id IS NOT NULL
  AND practice.completed_at IS NOT NULL
  AND practice.discarded_at IS NULL
  AND practice.expired_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_student_question_attempts embedded
    JOIN public.ucat_live_sessions live ON live.session_id = embedded.session_id
    WHERE embedded.id = practice.id AND embedded.module_block_id IS NOT NULL
      AND live.ended_at IS NULL
  );

CREATE OR REPLACE VIEW public.vstudent_ucat_live_practice_question_reviews
WITH (security_barrier = true)
AS
SELECT attempt.student_practice_session_id, attempt.question_id, attempt.score,
  attempt.time_spent_seconds,
  coalesce(question.time_burden_seconds, (attempt.content_snapshot #>> '{question,timeBurdenSeconds}')::integer) AS time_burden_seconds,
  coalesce(question.response_type, (attempt.content_snapshot #>> '{question,responseType}')::public.ucat_response_type) AS response_type,
  coalesce(question.answer_scheme, (attempt.content_snapshot #>> '{question,answerScheme}')::public.ucat_answer_scheme) AS answer_scheme,
  coalesce(category.name, attempt.content_snapshot #>> '{stem,categoryName}') AS category_name,
  coalesce(stem.question_stem_category_id, (attempt.content_snapshot #>> '{stem,categoryId}')::uuid) AS question_stem_category_id,
  attempt.answer_snapshot, attempt.is_flagged, attempt.is_submitted
FROM public.student_question_attempts attempt
JOIN public.student_practice_sessions practice ON practice.id = attempt.student_practice_session_id
JOIN public.students student ON student.id = practice.student_id AND student.id = attempt.student_id
LEFT JOIN public.ucat_questions question ON question.id = attempt.question_id
LEFT JOIN public.question_stems stem ON stem.id = question.question_stem_id
LEFT JOIN public.question_stem_categories category ON category.id = stem.question_stem_category_id
WHERE student.user_id = (SELECT auth.uid())
  AND practice.live_session_id IS NOT NULL
  AND practice.completed_at IS NOT NULL
  AND practice.discarded_at IS NULL
  AND practice.expired_at IS NULL
  AND attempt.is_submitted
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_student_question_attempts embedded
    JOIN public.ucat_live_sessions live ON live.session_id = embedded.session_id
    WHERE embedded.id = practice.id AND embedded.module_block_id IS NOT NULL
      AND live.ended_at IS NULL
  );


CREATE OR REPLACE VIEW public.vstudent_ucat_my_practice_sessions
WITH (security_invoker = false)
AS
SELECT
  sps.id,
  sps.student_id,
  sps.ucat_section_id,
  us.name AS section_name,
  sps.section_key,
  sps.stems_snapshot,
  sps.score_points,
  sps.total_points,
  sps.question_count,
  sps.started_at,
  sps.completed_at,
  sps.unlimited
FROM public.student_practice_sessions sps
JOIN public.ucat_sections us ON us.id = sps.ucat_section_id
WHERE public.is_ucat_online_student()
  AND sps.student_id = public.current_student_id()
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_student_question_attempts embedded
    JOIN public.ucat_live_sessions live ON live.session_id = embedded.session_id
    WHERE embedded.id = sps.id AND embedded.module_block_id IS NOT NULL
      AND live.ended_at IS NULL
  );

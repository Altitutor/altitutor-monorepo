CREATE TABLE public.ucat_live_student_module_completions (
  block_id uuid NOT NULL REFERENCES public.ucat_live_session_blocks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  completed_at timestamptz NOT NULL DEFAULT now(),
  score_points numeric,
  total_points numeric,
  trainer_points numeric,
  PRIMARY KEY (block_id, student_id)
);

ALTER TABLE public.ucat_live_student_module_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_module_completions FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_module_activity_totals(p_block_id uuid, p_module_id uuid, p_student_id uuid)
RETURNS TABLE (activity_count integer, complete_count integer, score_points numeric, total_points numeric, trainer_points numeric)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT count(*)::integer, count(*) FILTER (WHERE activity.complete)::integer,
    sum(activity.score_points), sum(activity.total_points), sum(activity.trainer_points)
  FROM (
    SELECT attempt.completed_at IS NOT NULL AND attempt.score_points IS NOT NULL AND attempt.total_points IS NOT NULL AS complete,
      attempt.score_points, attempt.total_points, NULL::numeric AS trainer_points
    FROM public.ucat_learning_module_blocks item
    LEFT JOIN public.ucat_live_student_question_attempts attempt
      ON attempt.block_id = p_block_id AND attempt.module_block_id = item.id AND attempt.student_id = p_student_id
    WHERE item.learning_module_id = p_module_id AND item.deleted_at IS NULL
      AND item.block_type IN ('question', 'question_stem')
      AND (attempt.id IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.ucat_questions question
        JOIN public.question_stems stem ON stem.id = question.question_stem_id AND stem.deleted_at IS NULL
        WHERE question.deleted_at IS NULL
          AND ((item.block_type = 'question' AND question.id = item.question_id)
            OR (item.block_type = 'question_stem' AND stem.id = item.question_stem_id))
      ))
    UNION ALL
    SELECT (attempt.state->>'isCompleted')::boolean IS TRUE, NULL::numeric, NULL::numeric,
      (attempt.state #>> '{attempt,score}')::numeric
    FROM public.ucat_learning_module_blocks item
    JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = p_block_id AND queue.module_block_id = item.id
    LEFT JOIN public.ucat_live_student_module_trainer_attempts attempt
      ON attempt.block_id = queue.block_id AND attempt.module_block_id = queue.module_block_id AND attempt.student_id = p_student_id
    WHERE item.learning_module_id = p_module_id AND item.deleted_at IS NULL
      AND item.block_type = 'skill_trainer' AND cardinality(queue.item_ids) > 0
  ) activity;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_module_activity_totals(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ucat_live_student_module_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT jsonb_build_object(
    'title', module.title,
    'description', module.description,
    'activityCount', totals.activity_count,
    'completeCount', totals.complete_count,
    'completion', CASE WHEN completion.completed_at IS NOT NULL THEN jsonb_build_object(
      'score_points', completion.score_points, 'total_points', completion.total_points, 'trainer_points', completion.trainer_points
    ) END,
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
  JOIN public.students student ON student.user_id = p_actor_user_id
  LEFT JOIN public.ucat_live_student_module_completions completion ON completion.block_id = block.id AND completion.student_id = student.id
  CROSS JOIN LATERAL public.ucat_live_module_activity_totals(block.id, module.id, student.id) totals
  WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
    AND block.id = p_block_id AND block.resource_kind = 'learning-module'
    AND module.kind = 'lesson' AND module.deleted_at IS NULL;
  IF result IS NULL THEN
    RAISE EXCEPTION 'Live learning module unavailable' USING ERRCODE = 'PT409';
  END IF;
  RETURN result;
END;
$$;

CREATE FUNCTION public.ucat_live_student_finish_module(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_id uuid;
  module_id uuid;
  totals record;
  completion public.ucat_live_student_module_completions%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT module.id INTO module_id
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block
    ON block.id = live.active_block_id AND block.session_id = live.session_id AND block.resource_kind = 'learning-module'
  JOIN public.ucat_learning_modules module ON module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
  WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL AND block.id = p_block_id
  FOR UPDATE OF live;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Live learning module unavailable' USING ERRCODE = 'PT409';
  END IF;

  SELECT student.id INTO actor_id
  FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
  WHERE student.user_id = p_actor_user_id
  FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO completion FROM public.ucat_live_student_module_completions
  WHERE block_id = p_block_id AND student_id = actor_id;
  IF NOT FOUND THEN
    SELECT * INTO totals FROM public.ucat_live_module_activity_totals(p_block_id, module_id, actor_id);
    IF totals.complete_count < totals.activity_count THEN
      RAISE EXCEPTION 'Complete the activities before finishing this learning module' USING ERRCODE = 'PT409';
    END IF;
    INSERT INTO public.ucat_live_student_module_completions (block_id, student_id, score_points, total_points, trainer_points)
    VALUES (p_block_id, actor_id, totals.score_points, totals.total_points, totals.trainer_points)
    RETURNING * INTO completion;
  END IF;

  RETURN jsonb_build_object(
    'score_points', completion.score_points, 'total_points', completion.total_points, 'trainer_points', completion.trainer_points
  );
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_finish_module(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_finish_module(uuid, uuid, uuid) TO service_role;

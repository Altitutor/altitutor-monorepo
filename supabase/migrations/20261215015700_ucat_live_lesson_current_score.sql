CREATE FUNCTION public.ucat_live_student_module_questions_current_score_input(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  JOIN public.ucat_live_sessions live ON live.session_id = existing.session_id AND live.active_block_id = existing.block_id AND live.ended_at IS NULL
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id = p_module_block_id AND existing.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Live questions unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_current_score_input(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_current_score_input(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_questions_record_current_score(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_responses jsonb, p_score numeric, p_correct_count integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  IF p_score IS NULL OR p_score < 0 OR p_correct_count IS NULL OR p_correct_count < 0 OR jsonb_typeof(p_responses) IS DISTINCT FROM 'object' OR p_correct_count > (SELECT count(*) FROM jsonb_object_keys(p_responses)) THEN
    RAISE EXCEPTION 'Invalid live score' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_question_attempts attempt SET current_score_points = p_score, current_correct_count = p_correct_count, current_score_responses = p_responses
  FROM public.students student, public.sessions_students assignment, public.ucat_live_sessions live
  WHERE attempt.student_id = student.id AND student.user_id = p_actor_user_id
    AND assignment.student_id = student.id AND assignment.session_id = attempt.session_id
    AND live.session_id = attempt.session_id AND live.active_block_id = attempt.block_id AND live.ended_at IS NULL
    AND attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.module_block_id = p_module_block_id AND attempt.completed_at IS NULL AND attempt.responses = p_responses;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_record_current_score(uuid,uuid,uuid,uuid,jsonb,numeric,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_record_current_score(uuid,uuid,uuid,uuid,jsonb,numeric,integer) TO service_role;

CREATE OR REPLACE VIEW public.vtutor_ucat_live_lesson_progress WITH (security_barrier = true) AS
WITH exercises AS (
  SELECT block.id AS block_id, item.id AS module_block_id, 'question'::text AS resource_kind, 'Lesson question'::text AS label
  FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_module_blocks item ON item.learning_module_id = block.resource_id
  WHERE block.resource_kind = 'learning-module' AND item.deleted_at IS NULL
    AND ((item.block_type = 'question' AND item.question_id IS NOT NULL) OR (item.block_type = 'question_stem' AND item.question_stem_id IS NOT NULL))
  UNION ALL
  SELECT queue.block_id, queue.module_block_id, 'skill-trainer'::text, COALESCE(trainer.name, 'Lesson trainer')
  FROM public.ucat_live_module_trainer_queues queue
  LEFT JOIN public.ucat_skill_trainers trainer ON trainer.id = queue.trainer_id
)
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, exercise.module_block_id, exercise.resource_kind, exercise.label,
  (presence.last_seen_at > now() - interval '35 seconds') IS TRUE AS present,
  CASE WHEN exercise.resource_kind = 'question' THEN question.id IS NOT NULL ELSE trainer.id IS NOT NULL END AS started,
  CASE WHEN exercise.resource_kind = 'question' THEN question.completed_at IS NOT NULL ELSE COALESCE(trainer.state->>'isCompleted' = 'true', false) END AS completed,
  CASE WHEN exercise.resource_kind = 'question' AND question.id IS NOT NULL THEN COALESCE((SELECT item.ordinality FROM jsonb_array_elements(question.marking_snapshot) WITH ORDINALITY item(value, ordinality) WHERE item.value->>'question_id' = question.current_question_id::text), 1)::integer
    WHEN exercise.resource_kind = 'skill-trainer' AND trainer.id IS NOT NULL THEN (trainer.state#>>'{attempt,current_item_index}')::integer + 1 ELSE NULL END AS item_position,
  CASE WHEN exercise.resource_kind = 'question' AND question.id IS NOT NULL THEN jsonb_array_length(question.marking_snapshot)
    WHEN exercise.resource_kind = 'skill-trainer' THEN cardinality(queue.item_ids) ELSE NULL END AS item_count,
  CASE WHEN exercise.resource_kind = 'question' THEN (SELECT count(*) FROM jsonb_each(question.responses) response WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string') OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb))::integer ELSE NULL END AS answered_count,
  CASE WHEN exercise.resource_kind = 'question' AND question.completed_at IS NOT NULL THEN question.score_points
    WHEN exercise.resource_kind = 'question' AND question.current_score_responses = question.responses THEN question.current_score_points
    WHEN exercise.resource_kind = 'skill-trainer' AND trainer.id IS NOT NULL THEN (trainer.state#>>'{attempt,score}')::numeric ELSE NULL END AS score,
  CASE WHEN exercise.resource_kind = 'question' AND question.current_score_responses = question.responses THEN question.current_correct_count ELSE NULL END AS correct_count
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'learning-module'
JOIN exercises exercise ON exercise.block_id = block.id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_question_attempts question ON exercise.resource_kind = 'question' AND question.block_id = block.id AND question.module_block_id = exercise.module_block_id AND question.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_module_trainer_attempts trainer ON exercise.resource_kind = 'skill-trainer' AND trainer.block_id = block.id AND trainer.module_block_id = exercise.module_block_id AND trainer.student_id = roster.student_id
LEFT JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = block.id AND queue.module_block_id = exercise.module_block_id;
REVOKE ALL ON public.vtutor_ucat_live_lesson_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_lesson_progress TO authenticated, service_role;

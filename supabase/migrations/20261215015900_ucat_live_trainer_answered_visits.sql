ALTER TABLE public.ucat_live_student_trainer_attempts ADD COLUMN answered_visit_count integer, ADD COLUMN current_visit_answered boolean;
ALTER TABLE public.ucat_live_student_trainer_attempts ALTER COLUMN answered_visit_count SET DEFAULT 0, ALTER COLUMN current_visit_answered SET DEFAULT false;
ALTER TABLE public.ucat_live_student_module_trainer_attempts ADD COLUMN answered_visit_count integer, ADD COLUMN current_visit_answered boolean;
ALTER TABLE public.ucat_live_student_module_trainer_attempts ALTER COLUMN answered_visit_count SET DEFAULT 0, ALTER COLUMN current_visit_answered SET DEFAULT false;

CREATE OR REPLACE FUNCTION public.ucat_live_student_trainer_save(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_version integer, p_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; saved jsonb;
BEGIN
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_trainer_content(p_actor_user_id, p_session_id, p_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  UPDATE public.ucat_live_student_trainer_attempts SET state = p_state, version = version + 1, answered_visit_count = NULL, current_visit_answered = NULL
  WHERE block_id = p_block_id AND session_id = p_session_id AND student_id = actor_id AND version = p_expected_version
    AND ((state->'attempt'->>'ends_at')::timestamptz > clock_timestamp() OR (p_state->>'isCompleted')::boolean IS TRUE)
  RETURNING state INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trainer attempt changed' USING ERRCODE = 'PT409'; END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_trainer_save(uuid,uuid,uuid,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_trainer_save(uuid,uuid,uuid,integer,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.ucat_live_student_module_trainer_save(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_expected_version integer, p_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; saved jsonb;
BEGIN
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_module_trainer_content(p_actor_user_id, p_session_id, p_block_id, p_module_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  UPDATE public.ucat_live_student_module_trainer_attempts SET state = p_state, version = version + 1, answered_visit_count = NULL, current_visit_answered = NULL
  WHERE block_id = p_block_id AND module_block_id = p_module_block_id AND session_id = p_session_id AND student_id = actor_id AND version = p_expected_version
    AND ((state->'attempt'->>'ends_at')::timestamptz > clock_timestamp() OR (p_state->>'isCompleted')::boolean IS TRUE)
  RETURNING state INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trainer attempt changed' USING ERRCODE = 'PT409'; END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_trainer_save(uuid,uuid,uuid,uuid,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_trainer_save(uuid,uuid,uuid,uuid,integer,jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_trainer_save_counted(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_version integer, p_state jsonb, p_answered boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; saved jsonb;
BEGIN
  IF p_answered IS NULL THEN RAISE EXCEPTION 'Invalid trainer count' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_trainer_content(p_actor_user_id, p_session_id, p_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  UPDATE public.ucat_live_student_trainer_attempts SET state = p_state, version = version + 1,
    answered_visit_count = CASE WHEN answered_visit_count IS NULL THEN NULL WHEN p_answered AND current_visit_answered IS FALSE THEN answered_visit_count + 1 ELSE answered_visit_count END,
    current_visit_answered = CASE WHEN answered_visit_count IS NULL THEN NULL WHEN (p_state#>>'{attempt,current_item_index}')::integer <> (state#>>'{attempt,current_item_index}')::integer THEN false ELSE current_visit_answered OR p_answered END
  WHERE block_id = p_block_id AND session_id = p_session_id AND student_id = actor_id AND version = p_expected_version
    AND ((state->'attempt'->>'ends_at')::timestamptz > clock_timestamp() OR (p_state->>'isCompleted')::boolean IS TRUE)
  RETURNING state INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trainer attempt changed' USING ERRCODE = 'PT409'; END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_trainer_save_counted(uuid,uuid,uuid,integer,jsonb,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_trainer_save_counted(uuid,uuid,uuid,integer,jsonb,boolean) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_trainer_save_counted(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_expected_version integer, p_state jsonb, p_answered boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; saved jsonb;
BEGIN
  IF p_answered IS NULL THEN RAISE EXCEPTION 'Invalid trainer count' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_module_trainer_content(p_actor_user_id, p_session_id, p_block_id, p_module_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  UPDATE public.ucat_live_student_module_trainer_attempts SET state = p_state, version = version + 1,
    answered_visit_count = CASE WHEN answered_visit_count IS NULL THEN NULL WHEN p_answered AND current_visit_answered IS FALSE THEN answered_visit_count + 1 ELSE answered_visit_count END,
    current_visit_answered = CASE WHEN answered_visit_count IS NULL THEN NULL WHEN (p_state#>>'{attempt,current_item_index}')::integer <> (state#>>'{attempt,current_item_index}')::integer THEN false ELSE current_visit_answered OR p_answered END
  WHERE block_id = p_block_id AND module_block_id = p_module_block_id AND session_id = p_session_id AND student_id = actor_id AND version = p_expected_version
    AND ((state->'attempt'->>'ends_at')::timestamptz > clock_timestamp() OR (p_state->>'isCompleted')::boolean IS TRUE)
  RETURNING state INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trainer attempt changed' USING ERRCODE = 'PT409'; END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_trainer_save_counted(uuid,uuid,uuid,uuid,integer,jsonb,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_trainer_save_counted(uuid,uuid,uuid,uuid,integer,jsonb,boolean) TO service_role;

CREATE OR REPLACE VIEW public.vtutor_ucat_live_trainer_progress WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, (presence.last_seen_at > now() - interval '35 seconds') IS TRUE AS present,
  attempt.id IS NOT NULL AS started, COALESCE(attempt.state->>'isCompleted' = 'true', false) AS completed,
  CASE WHEN attempt.id IS NOT NULL THEN CASE WHEN cardinality(block.trainer_item_ids) > 0 THEN ((attempt.state#>>'{attempt,current_item_index}')::integer % cardinality(block.trainer_item_ids)) + 1 ELSE (attempt.state#>>'{attempt,current_item_index}')::integer + 1 END ELSE NULL END AS item_position,
  cardinality(block.trainer_item_ids) AS item_count,
  CASE WHEN attempt.id IS NOT NULL THEN (attempt.state#>>'{attempt,score}')::numeric ELSE NULL END AS score,
  attempt.answered_visit_count AS answered_count
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'skill-trainer'
LEFT JOIN public.ucat_live_student_trainer_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id;
REVOKE ALL ON public.vtutor_ucat_live_trainer_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_trainer_progress TO authenticated, service_role;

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
    WHEN exercise.resource_kind = 'skill-trainer' AND trainer.id IS NOT NULL THEN CASE WHEN cardinality(queue.item_ids) > 0 THEN ((trainer.state#>>'{attempt,current_item_index}')::integer % cardinality(queue.item_ids)) + 1 ELSE (trainer.state#>>'{attempt,current_item_index}')::integer + 1 END ELSE NULL END AS item_position,
  CASE WHEN exercise.resource_kind = 'question' AND question.id IS NOT NULL THEN jsonb_array_length(question.marking_snapshot)
    WHEN exercise.resource_kind = 'skill-trainer' THEN cardinality(queue.item_ids) ELSE NULL END AS item_count,
  CASE WHEN exercise.resource_kind = 'question' THEN (SELECT count(*) FROM jsonb_each(question.responses) response WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string') OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb))::integer ELSE trainer.answered_visit_count END AS answered_count,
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

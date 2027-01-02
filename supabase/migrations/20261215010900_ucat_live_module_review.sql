CREATE FUNCTION public.ucat_live_module_question_review_payload(p_student_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  SELECT jsonb_build_object('questions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'position', question.ordinality, 'content', question.value->'content_snapshot', 'response', attempt.responses->(question.value->>'question_id')
  ) ORDER BY question.ordinality) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE attempt.completed_at IS NOT NULL OR (attempt.responses->(question.value->>'question_id')->>'kind' = 'single_select'
      AND jsonb_typeof(attempt.responses->(question.value->>'question_id')->'selectedOptionId') = 'string')
      OR (attempt.responses->(question.value->>'question_id')->>'kind' = 'placement'
      AND attempt.responses->(question.value->>'question_id')->'placements' <> '{}'::jsonb)), '[]'::jsonb))
  INTO result FROM public.ucat_live_student_question_attempts attempt
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.module_block_id = p_module_block_id AND attempt.student_id = p_student_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No question attempt for this lesson block' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_module_question_review_payload(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_module_question_review_payload(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_questions_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid;
BEGIN
  PERFORM public.ucat_live_student_review(p_actor_user_id, p_session_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  RETURN public.ucat_live_module_question_review_payload(actor_id, p_session_id, p_block_id, p_module_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_review(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_review(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_module_questions_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_user_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id JOIN public.staff tutor ON tutor.id = assignment.staff_id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
      AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence) THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  SELECT student.user_id INTO student_user_id FROM public.sessions_students assignment JOIN public.students student ON student.id = assignment.student_id
    WHERE assignment.session_id = p_session_id AND assignment.student_id = p_student_id;
  IF student_user_id IS NULL THEN RAISE EXCEPTION 'Student not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN public.ucat_live_student_module_questions_review(student_user_id, p_session_id, p_block_id, p_module_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_module_questions_review(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_module_questions_review(uuid,uuid,uuid,uuid,uuid) TO service_role;

CREATE VIEW public.vtutor_ucat_live_module_student_work WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name, block.id AS block_id,
  block.position, attempt.module_block_id, CASE WHEN attempt.module_question_kind = 'question_stem' THEN 'stem' ELSE 'question' END AS resource_kind, 'Lesson question'::text AS label,
  attempt.completed_at IS NOT NULL AS completed, attempt.score_points AS score, attempt.total_points AS total, NULL::integer AS items_completed
FROM public.vtutor_operational_sessions_students roster JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NOT NULL
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id AND attempt.module_block_id IS NOT NULL
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name, block.id, block.position, attempt.module_block_id,
  'skill-trainer'::text, COALESCE(trainer.name, 'Lesson trainer'), (attempt.state->>'isCompleted')::boolean,
  (attempt.state->'attempt'->>'score')::numeric, NULL::numeric, (attempt.state#>>'{attempt,current_item_index}')::integer
FROM public.vtutor_operational_sessions_students roster JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NOT NULL
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
JOIN public.ucat_live_student_module_trainer_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = attempt.block_id AND queue.module_block_id = attempt.module_block_id
LEFT JOIN public.ucat_skill_trainers trainer ON trainer.id = queue.trainer_id;
REVOKE ALL ON public.vtutor_ucat_live_module_student_work FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_module_student_work TO authenticated, service_role;

CREATE FUNCTION public.ucat_live_student_module_review(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; result jsonb;
BEGIN
  PERFORM public.ucat_live_student_review(p_actor_user_id, p_session_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  SELECT COALESCE(jsonb_agg(to_jsonb(work) ORDER BY work.position, work.module_block_id), '[]'::jsonb) INTO result FROM (
    SELECT block.id AS block_id, block.position, attempt.module_block_id, CASE WHEN attempt.module_question_kind = 'question_stem' THEN 'stem' ELSE 'question' END AS resource_kind,
      'Lesson question'::text AS label, attempt.completed_at IS NOT NULL AS completed,
      attempt.score_points AS score, attempt.total_points AS total, NULL::integer AS items_completed
    FROM public.ucat_live_student_question_attempts attempt JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id
    WHERE attempt.session_id = p_session_id AND attempt.student_id = actor_id AND attempt.module_block_id IS NOT NULL
    UNION ALL
    SELECT block.id, block.position, attempt.module_block_id, 'skill-trainer'::text, COALESCE(trainer.name, 'Lesson trainer'),
      (attempt.state->>'isCompleted')::boolean, (attempt.state->'attempt'->>'score')::numeric, NULL::numeric,
      (attempt.state#>>'{attempt,current_item_index}')::integer
    FROM public.ucat_live_student_module_trainer_attempts attempt JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id
    JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = attempt.block_id AND queue.module_block_id = attempt.module_block_id
    LEFT JOIN public.ucat_skill_trainers trainer ON trainer.id = queue.trainer_id
    WHERE attempt.session_id = p_session_id AND attempt.student_id = actor_id
  ) work;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_review(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_review(uuid,uuid) TO service_role;

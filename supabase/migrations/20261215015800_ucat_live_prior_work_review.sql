CREATE VIEW public.vtutor_ucat_live_module_recorded_work WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, attempt.module_block_id,
  CASE WHEN attempt.module_question_kind = 'question_stem' THEN 'stem' ELSE 'question' END AS resource_kind,
  'Lesson question'::text AS label, attempt.completed_at IS NOT NULL AS completed,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points ELSE NULL END AS score,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.total_points ELSE NULL END AS total,
  NULL::integer AS items_completed
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id AND block.resource_kind = 'learning-module'
JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id AND attempt.module_block_id IS NOT NULL
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, block.position, attempt.module_block_id, 'skill-trainer'::text,
  COALESCE(trainer.name, 'Lesson trainer'), COALESCE((attempt.state->>'isCompleted')::boolean, false),
  (attempt.state->'attempt'->>'score')::numeric, NULL::numeric,
  (attempt.state#>>'{attempt,current_item_index}')::integer
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id AND block.resource_kind = 'learning-module'
JOIN public.ucat_live_student_module_trainer_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = attempt.block_id AND queue.module_block_id = attempt.module_block_id
LEFT JOIN public.ucat_skill_trainers trainer ON trainer.id = queue.trainer_id;
REVOKE ALL ON public.vtutor_ucat_live_module_recorded_work FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_module_recorded_work TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ucat_live_tutor_current_mock(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    JOIN public.ucat_live_session_presence presence ON presence.session_id = session.id AND presence.staff_id = tutor.id
    JOIN public.sessions_students roster ON roster.session_id = session.id AND roster.student_id = p_student_id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence AND presence.last_seen_at > now() - interval '35 seconds')
  THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object('questions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'position', question.ordinality, 'content', question.value->'content_snapshot',
    'response', attempt.responses->(question.value->>'set_id')->(question.value->>'question_id'),
    'outcome', CASE WHEN attempt.current_marked_responses = attempt.responses THEN attempt.current_marked_outcomes->(question.value->>'set_id')->(question.value->>'question_id') ELSE NULL END
  ) ORDER BY question.ordinality) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE (question.value->'content_snapshot') IS NOT NULL
      AND attempt.current_marked_responses = attempt.responses
      AND attempt.current_marked_outcomes->(question.value->>'set_id')->>(question.value->>'question_id') IN ('correct', 'incorrect', 'partial')
      AND (
      (attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->>'kind' = 'single_select'
        AND jsonb_typeof(attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->'selectedOptionId') = 'string')
      OR (attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->>'kind' = 'placement'
        AND attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->'placements' <> '{}'::jsonb))), '[]'::jsonb))
  INTO result FROM public.ucat_live_student_mock_attempts attempt
  JOIN public.ucat_live_sessions live ON live.session_id = attempt.session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
  JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id AND block.session_id = attempt.session_id AND block.resource_kind = 'mock'
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.student_id = p_student_id;
  IF result IS NULL THEN RAISE EXCEPTION 'Live mock unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_current_mock(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_current_mock(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_current_module_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    JOIN public.ucat_live_session_presence presence ON presence.session_id = session.id AND presence.staff_id = tutor.id
    JOIN public.sessions_students roster ON roster.session_id = session.id AND roster.student_id = p_student_id
    JOIN public.ucat_live_sessions live ON live.session_id = session.id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
    JOIN public.ucat_live_session_blocks block ON block.session_id = session.id AND block.id = p_block_id AND block.resource_kind = 'learning-module'
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence AND presence.last_seen_at > now() - interval '35 seconds')
  THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN public.ucat_live_module_question_review_payload(p_student_id, p_session_id, p_block_id, p_module_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_current_module_questions(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_current_module_questions(uuid,uuid,uuid,uuid,uuid) TO service_role;

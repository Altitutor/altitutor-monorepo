ALTER FUNCTION public.ucat_live_student_review(uuid, uuid) RENAME TO ucat_live_student_review_without_mock;

CREATE FUNCTION public.ucat_live_student_review(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; mock_work jsonb;
BEGIN
  result := public.ucat_live_student_review_without_mock(p_actor_user_id, p_session_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('block_id', block.id, 'position', block.position,
    'resource_kind', 'mock', 'label', COALESCE(attempt.mock_content_snapshot->>'name', 'Mock'),
    'completed', attempt.completed_at IS NOT NULL, 'score', published.score_points, 'total', published.total_points,
    'answered', (SELECT count(*) FROM jsonb_each(attempt.responses) section CROSS JOIN LATERAL jsonb_each(section.value) response
      WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
        OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)),
    'question_count', jsonb_array_length(attempt.marking_snapshot)) ORDER BY block.position), '[]'::jsonb)
  INTO mock_work FROM public.ucat_live_student_mock_attempts attempt
  JOIN public.students student ON student.id = attempt.student_id AND student.user_id = p_actor_user_id
  JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id AND block.session_id = p_session_id
  LEFT JOIN public.student_ucat_mock_attempts published ON published.id = attempt.id AND published.student_id = attempt.student_id
  WHERE attempt.session_id = p_session_id;
  RETURN result || mock_work;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_review(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_review(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_mock_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_student_review_without_mock(p_actor_user_id, p_session_id);
  SELECT jsonb_build_object('questions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'position', question.ordinality, 'content', question.value->'content_snapshot',
    'response', attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')
  ) ORDER BY question.ordinality) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
  WHERE attempt.completed_at IS NOT NULL OR (attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->>'kind' = 'single_select'
    AND jsonb_typeof(attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->'selectedOptionId') = 'string')
    OR (attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->>'kind' = 'placement'
      AND attempt.responses->(question.value->>'set_id')->(question.value->>'question_id')->'placements' <> '{}'::jsonb)), '[]'::jsonb))
  INTO result FROM public.ucat_live_student_mock_attempts attempt JOIN public.students student ON student.id = attempt.student_id
  WHERE student.user_id = p_actor_user_id AND attempt.session_id = p_session_id AND attempt.block_id = p_block_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No mock attempt for this block' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_review(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_review(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_mock_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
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
  RETURN public.ucat_live_student_mock_review(student_user_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_mock_review(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_mock_review(uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE VIEW public.vtutor_ucat_live_student_work WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, block.resource_kind,
  COALESCE(set_attempt.set_content_snapshot->>'catalogName', trainer.name, block.resource_kind) AS label,
  CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.completed_at IS NOT NULL WHEN question_attempt.id IS NOT NULL THEN question_attempt.completed_at IS NOT NULL ELSE (trainer_attempt.state->>'isCompleted')::boolean END AS completed,
  CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.score_points WHEN question_attempt.id IS NOT NULL THEN question_attempt.score_points ELSE (trainer_attempt.state->'attempt'->>'score')::numeric END AS score,
  COALESCE(set_attempt.total_points, question_attempt.total_points) AS total
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
LEFT JOIN public.ucat_live_student_set_attempts set_attempt ON set_attempt.block_id = block.id AND set_attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_question_attempts question_attempt ON question_attempt.block_id = block.id AND question_attempt.student_id = roster.student_id AND question_attempt.module_block_id IS NULL
LEFT JOIN public.ucat_live_student_trainer_attempts trainer_attempt ON trainer_attempt.block_id = block.id AND trainer_attempt.student_id = roster.student_id
LEFT JOIN public.ucat_skill_trainers trainer ON block.resource_kind = 'skill-trainer' AND trainer.id = block.resource_id
WHERE set_attempt.id IS NOT NULL OR question_attempt.id IS NOT NULL OR trainer_attempt.student_id IS NOT NULL
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, block.position, block.resource_kind, COALESCE(attempt.mock_content_snapshot->>'name', 'Mock'),
  attempt.completed_at IS NOT NULL, published.score_points, published.total_points
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id AND block.resource_kind = 'mock'
JOIN public.ucat_live_student_mock_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.student_ucat_mock_attempts published ON published.id = attempt.id AND published.student_id = attempt.student_id;

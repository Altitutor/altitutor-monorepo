ALTER TABLE public.ucat_live_student_mock_attempts
  ADD COLUMN current_marked_responses jsonb,
  ADD COLUMN current_marked_outcomes jsonb;

CREATE FUNCTION public.ucat_live_student_mock_current_marking(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_mock_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_mock_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students roster ON roster.session_id = existing.session_id AND roster.student_id = existing.student_id
  JOIN public.ucat_live_sessions live ON live.session_id = existing.session_id AND live.active_block_id = existing.block_id AND live.ended_at IS NULL
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Live mock unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_current_marking(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_current_marking(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_mock_record_current_marking(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_responses jsonb, p_outcomes jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  IF jsonb_typeof(p_responses) IS DISTINCT FROM 'object' OR jsonb_typeof(p_outcomes) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid live mock marking' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p_outcomes) section WHERE jsonb_typeof(section.value) IS DISTINCT FROM 'object') THEN
    RAISE EXCEPTION 'Invalid live mock marking' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p_outcomes) section CROSS JOIN LATERAL jsonb_each_text(section.value) outcome
    WHERE outcome.value NOT IN ('correct', 'incorrect', 'partial') OR NOT COALESCE(p_responses->section.key, '{}'::jsonb) ? outcome.key) THEN
    RAISE EXCEPTION 'Invalid live mock marking' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_mock_attempts attempt SET current_marked_responses = p_responses, current_marked_outcomes = p_outcomes
  FROM public.students student, public.sessions_students roster, public.ucat_live_sessions live
  WHERE student.id = attempt.student_id AND student.user_id = p_actor_user_id
    AND roster.session_id = attempt.session_id AND roster.student_id = student.id
    AND live.session_id = attempt.session_id AND live.active_block_id = attempt.block_id AND live.ended_at IS NULL
    AND attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.completed_at IS NULL AND attempt.responses = p_responses;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_record_current_marking(uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_record_current_marking(uuid,uuid,uuid,jsonb,jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_current_mock(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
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
  JOIN public.ucat_live_sessions live ON live.session_id = attempt.session_id AND live.active_block_id = attempt.block_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
  JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id AND block.session_id = attempt.session_id AND block.resource_kind = 'mock'
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.student_id = p_student_id;
  IF result IS NULL THEN RAISE EXCEPTION 'Live mock unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_current_mock(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_current_mock(uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE VIEW public.vtutor_ucat_live_student_set_progress WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0) AS answered_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END AS question_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality
    FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END AS question_position,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END AS score_points,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END AS correct_count,
  attempt.total_points,
  (presence.last_seen_at > now() - interval '35 seconds') IS TRUE AS present, NULL::bigint AS marked_count
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'set'
LEFT JOIN public.ucat_live_student_set_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0),
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END,
  attempt.total_points, (presence.last_seen_at > now() - interval '35 seconds') IS TRUE, NULL::bigint
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind IN ('question', 'stem')
LEFT JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) section
    CROSS JOIN LATERAL jsonb_each(section.value) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0),
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END,
  (SELECT question.ordinality FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text),
  published.score_points,
  CASE WHEN attempt.current_marked_responses = attempt.responses THEN (SELECT count(*)::integer FROM jsonb_each(attempt.current_marked_outcomes) section CROSS JOIN LATERAL jsonb_each_text(section.value) outcome WHERE outcome.value = 'correct') ELSE NULL END,
  published.total_points, (presence.last_seen_at > now() - interval '35 seconds') IS TRUE,
  CASE WHEN attempt.current_marked_responses = attempt.responses THEN (SELECT count(*) FROM jsonb_each(attempt.current_marked_outcomes) section CROSS JOIN LATERAL jsonb_each_text(section.value) outcome) ELSE NULL END
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'mock'
LEFT JOIN public.ucat_live_student_mock_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.student_ucat_mock_attempts published ON published.id = attempt.id AND published.student_id = roster.student_id AND attempt.completed_at IS NOT NULL
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id;

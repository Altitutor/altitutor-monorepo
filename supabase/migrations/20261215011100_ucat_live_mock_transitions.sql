CREATE FUNCTION public.ucat_live_student_mock_transition(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_segment integer, p_advance boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_mock_attempts%ROWTYPE;
  next_started timestamptz; duration integer; advance_once boolean := COALESCE(p_advance, false);
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_mock_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.session_id = existing.session_id AND assignment.student_id = student.id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'This mock has not been started' USING ERRCODE = 'PT409'; END IF;
  IF advance_once AND (attempt.completed_at IS NOT NULL OR p_expected_segment IS DISTINCT FROM attempt.current_segment) THEN
    RAISE EXCEPTION 'Mock segment changed' USING ERRCODE = 'PT409';
  END IF;
  WHILE attempt.completed_at IS NULL AND (advance_once OR (attempt.segment_deadline_at IS NOT NULL AND attempt.segment_deadline_at <= clock_timestamp())) LOOP
    next_started := CASE WHEN attempt.segment_deadline_at IS NOT NULL AND attempt.segment_deadline_at <= clock_timestamp() THEN attempt.segment_deadline_at ELSE clock_timestamp() END;
    attempt.current_segment := attempt.current_segment + 1;
    attempt.segment_started_at := next_started;
    attempt.current_question_id := NULL;
    advance_once := false;
    IF attempt.current_segment >= jsonb_array_length(attempt.segments) THEN
      attempt.completed_at := next_started;
      attempt.segment_deadline_at := NULL;
    ELSE
      duration := (attempt.segments->attempt.current_segment->>'duration_seconds')::integer;
      attempt.segment_deadline_at := CASE WHEN duration > 0 THEN next_started + make_interval(secs => duration) ELSE NULL END;
    END IF;
  END LOOP;
  UPDATE public.ucat_live_student_mock_attempts SET current_segment = attempt.current_segment,
    segment_started_at = attempt.segment_started_at, segment_deadline_at = attempt.segment_deadline_at,
    current_question_id = attempt.current_question_id, completed_at = attempt.completed_at
  WHERE id = attempt.id;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_segment', attempt.current_segment, 'segment_started_at', attempt.segment_started_at, 'segment_deadline_at', attempt.segment_deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'segments', attempt.segments);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_transition(uuid,uuid,uuid,integer,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_transition(uuid,uuid,uuid,integer,boolean) TO service_role;

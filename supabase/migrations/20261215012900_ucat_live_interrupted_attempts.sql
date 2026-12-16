ALTER TABLE public.ucat_live_student_set_attempts ADD COLUMN inactive_since timestamptz, ADD COLUMN interrupted_at timestamptz;
ALTER TABLE public.ucat_live_student_mock_attempts ADD COLUMN inactive_since timestamptz, ADD COLUMN interrupted_at timestamptz;

CREATE FUNCTION public.ucat_live_track_interrupted_attempts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE moved_at timestamptz := clock_timestamp();
BEGIN
  IF OLD.active_block_id IS NOT DISTINCT FROM NEW.active_block_id THEN RETURN NEW; END IF;
  UPDATE public.ucat_live_student_set_attempts SET inactive_since = moved_at
  WHERE session_id = NEW.session_id AND block_id = OLD.active_block_id AND completed_at IS NULL AND interrupted_at IS NULL;
  UPDATE public.ucat_live_student_mock_attempts SET inactive_since = moved_at
  WHERE session_id = NEW.session_id AND block_id = OLD.active_block_id AND completed_at IS NULL AND interrupted_at IS NULL;
  UPDATE public.ucat_live_student_set_attempts
  SET interrupted_at = CASE WHEN deadline_at > inactive_since AND deadline_at <= moved_at THEN deadline_at ELSE interrupted_at END,
      inactive_since = NULL
  WHERE session_id = NEW.session_id AND block_id = NEW.active_block_id AND completed_at IS NULL AND inactive_since IS NOT NULL;
  UPDATE public.ucat_live_student_mock_attempts attempt
  SET interrupted_at = CASE WHEN deadline.final_deadline > attempt.inactive_since AND deadline.final_deadline <= moved_at THEN deadline.final_deadline ELSE attempt.interrupted_at END,
      inactive_since = NULL
  FROM (
    SELECT candidate.id,
      CASE WHEN candidate.segment_deadline_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(candidate.segments) WITH ORDINALITY segment(value, ord)
        WHERE segment.ord > candidate.current_segment + 1 AND COALESCE((segment.value->>'duration_seconds')::integer, 0) <= 0
      ) THEN candidate.segment_deadline_at + make_interval(secs => COALESCE((
        SELECT sum((segment.value->>'duration_seconds')::integer)::integer FROM jsonb_array_elements(candidate.segments) WITH ORDINALITY segment(value, ord)
        WHERE segment.ord > candidate.current_segment + 1
      ), 0)) END AS final_deadline
    FROM public.ucat_live_student_mock_attempts candidate WHERE candidate.session_id = NEW.session_id AND candidate.block_id = NEW.active_block_id
  ) deadline
  WHERE attempt.id = deadline.id AND attempt.completed_at IS NULL AND attempt.inactive_since IS NOT NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_track_interrupted_attempts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_track_interrupted_attempts AFTER UPDATE OF active_block_id ON public.ucat_live_sessions
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_track_interrupted_attempts();

CREATE OR REPLACE FUNCTION public.ucat_live_student_state(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE state jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_students assignment ON assignment.session_id = session.id
    JOIN public.students student ON student.id = assignment.student_id
    JOIN public.ucat_live_student_presence presence ON presence.session_id = session.id AND presence.student_id = student.id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE'
      AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
      AND student.user_id = p_actor_user_id AND presence.last_seen_at > now() - interval '35 seconds'
  ) THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object('started_at', live.started_at, 'ended_at', live.ended_at, 'active_block_id', live.active_block_id,
    'current_attempt', COALESCE((SELECT jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
      'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points, 'interrupted_at', attempt.interrupted_at,
      'score_pending', attempt.completed_at IS NULL AND attempt.current_score_responses IS DISTINCT FROM attempt.responses)
      FROM public.ucat_live_student_set_attempts attempt JOIN public.students student ON student.id = attempt.student_id
      WHERE attempt.block_id = live.active_block_id AND attempt.session_id = live.session_id AND student.user_id = p_actor_user_id),
      (SELECT jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', NULL,
        'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at,
        'score_points', attempt.score_points, 'total_points', attempt.total_points,
        'score_pending', attempt.completed_at IS NULL AND attempt.current_score_responses IS DISTINCT FROM attempt.responses,
        'direct_questions', true)
       FROM public.ucat_live_student_question_attempts attempt JOIN public.students student ON student.id = attempt.student_id
       WHERE attempt.block_id = live.active_block_id AND attempt.session_id = live.session_id AND student.user_id = p_actor_user_id AND attempt.module_block_id IS NULL)),
    'revision', live.revision, 'blocks', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', block.id, 'position', block.position, 'resource_kind', block.resource_kind,
      'resource_id', block.resource_id, 'visited_at', block.visited_at) ORDER BY block.position)
      FROM public.ucat_live_session_blocks block WHERE block.session_id = p_session_id), '[]'::jsonb))
  INTO state FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id;
  RETURN COALESCE(state, jsonb_build_object('started_at', NULL, 'ended_at', NULL, 'active_block_id', NULL, 'revision', 0, 'blocks', '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_student_finish_set(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'This set has not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.interrupted_at IS NOT NULL THEN RAISE EXCEPTION 'This set was interrupted by the session' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NULL AND (live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id) THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.completed_at IS NULL THEN
    UPDATE public.ucat_live_student_set_attempts SET completed_at = LEAST(now(), COALESCE(deadline_at, now()))
    WHERE id = attempt.id RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_student_mock_transition(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_segment integer, p_advance boolean)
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
  IF attempt.interrupted_at IS NOT NULL AND advance_once THEN RAISE EXCEPTION 'This mock was interrupted by the session' USING ERRCODE = 'PT409'; END IF;
  IF advance_once AND (attempt.completed_at IS NOT NULL OR p_expected_segment IS DISTINCT FROM attempt.current_segment) THEN
    RAISE EXCEPTION 'Mock segment changed' USING ERRCODE = 'PT409';
  END IF;
  WHILE attempt.completed_at IS NULL AND attempt.interrupted_at IS NULL AND (advance_once OR (attempt.segment_deadline_at IS NOT NULL AND attempt.segment_deadline_at <= clock_timestamp())) LOOP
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
    'interrupted_at', attempt.interrupted_at, 'current_segment', attempt.current_segment, 'segment_started_at', attempt.segment_started_at, 'segment_deadline_at', attempt.segment_deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'segments', attempt.segments);
END;
$$;

CREATE FUNCTION public.ucat_live_student_mock_state(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; live public.ucat_live_sessions%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT student.id INTO actor_id FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
  WHERE student.user_id = p_actor_user_id;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_session_blocks WHERE session_id = p_session_id AND id = p_block_id AND resource_kind = 'mock') THEN
    RAISE EXCEPTION 'This block is not a mock' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_student_mock_attempts WHERE block_id = p_block_id AND student_id = actor_id) THEN
    RETURN NULL;
  END IF;
  RETURN public.ucat_live_student_mock_transition(p_actor_user_id, p_session_id, p_block_id, NULL, false);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_state(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_state(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_questions_feedback(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT student.id INTO actor_id
  FROM public.students student
  JOIN public.ucat_live_sessions live ON live.session_id = p_session_id AND live.active_block_id = p_block_id AND live.ended_at IS NULL
  JOIN public.ucat_live_student_question_attempts attempt ON attempt.student_id = student.id AND attempt.session_id = p_session_id
    AND attempt.block_id = p_block_id AND attempt.module_block_id = p_module_block_id AND attempt.completed_at IS NOT NULL AND attempt.score_points IS NOT NULL
  WHERE student.user_id = p_actor_user_id;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'This lesson question is not complete' USING ERRCODE = 'PT409'; END IF;
  RETURN public.ucat_live_module_question_review_payload(actor_id, p_session_id, p_block_id, p_module_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_feedback(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_feedback(uuid,uuid,uuid,uuid) TO service_role;

CREATE TABLE public.ucat_live_student_mock_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  block_id uuid NOT NULL REFERENCES public.ucat_live_session_blocks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  mock_id uuid NOT NULL REFERENCES public.ucat_mocks(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  current_segment integer NOT NULL DEFAULT 0,
  segment_started_at timestamptz NOT NULL DEFAULT now(),
  segment_deadline_at timestamptz,
  current_question_id uuid REFERENCES public.ucat_questions(id),
  responses jsonb NOT NULL DEFAULT '{}'::jsonb,
  segments jsonb NOT NULL,
  mock_content_snapshot jsonb NOT NULL,
  marking_snapshot jsonb NOT NULL,
  UNIQUE (block_id, student_id)
);
ALTER TABLE public.ucat_live_student_mock_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_mock_attempts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_student_start_mock(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  attempt public.ucat_live_student_mock_attempts%ROWTYPE; item record; frozen jsonb; segments jsonb := '[]'::jsonb;
  marking jsonb := '[]'::jsonb; instructions jsonb; instructions_seconds integer; duration integer;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE session_id = p_session_id AND id = p_block_id AND resource_kind = 'mock';
  IF NOT FOUND THEN RAISE EXCEPTION 'This block is not a mock' USING ERRCODE = '22023'; END IF;
  SELECT student.id INTO actor_id FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
  WHERE student.user_id = p_actor_user_id FOR KEY SHARE OF assignment;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT * INTO attempt FROM public.ucat_live_student_mock_attempts WHERE block_id = p_block_id AND student_id = actor_id;
  IF NOT FOUND THEN
    SELECT mock.instructions_text INTO instructions FROM public.ucat_mocks mock WHERE mock.id = block.resource_id;
    IF jsonb_typeof(instructions->'content') = 'array' AND jsonb_array_length(instructions->'content') > 0 THEN
      segments := segments || jsonb_build_array(jsonb_build_object('type', 'instructions', 'content', instructions, 'duration_seconds', NULL));
    END IF;
    FOR item IN SELECT question_set.id, public.ucat_question_set_catalog_name(question_set.id) AS title, section.section_number
      FROM public.question_sets question_set JOIN public.ucat_sections section ON section.id = question_set.section_id
      WHERE question_set.mock_id = block.resource_id AND question_set.deleted_at IS NULL ORDER BY section.section_number, question_set.id
    LOOP
      duration := public.ucat_question_set_time_limit_seconds(item.id);
      SELECT section.instructions_text, section.instructions_time_limit_seconds INTO instructions, instructions_seconds
      FROM public.question_stems_question_sets member JOIN public.question_stems stem ON stem.id = member.question_stem_id AND stem.deleted_at IS NULL
      JOIN public.ucat_sections section ON section.id = stem.section_id WHERE member.question_set_id = item.id
      GROUP BY section.id, section.section_number ORDER BY count(*) DESC, section.section_number LIMIT 1;
      IF jsonb_typeof(instructions->'content') = 'array' AND jsonb_array_length(instructions->'content') > 0 THEN
        segments := segments || jsonb_build_array(jsonb_build_object('type', 'instructions', 'content', instructions,
          'duration_seconds', CASE WHEN duration > 0 THEN instructions_seconds ELSE NULL END));
      END IF;
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'question_id', question.id, 'response_type', question.response_type, 'answer_scheme', question.answer_scheme,
        'section_name', section.name, 'set_id', item.id, 'content_snapshot', public.ucat_question_content_snapshot(question.id),
        'options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.id, 'index', option.index, 'answer_key_value', option.answer_key_value)
          ORDER BY option.index, option.id) FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL), '[]'::jsonb)
      ) ORDER BY member.index, question.index, question.id), '[]'::jsonb) INTO frozen
      FROM public.question_stems_question_sets member JOIN public.question_stems stem ON stem.id = member.question_stem_id AND stem.deleted_at IS NULL
      JOIN public.ucat_sections section ON section.id = stem.section_id JOIN public.ucat_questions question ON question.question_stem_id = stem.id AND question.deleted_at IS NULL
      WHERE member.question_set_id = item.id;
      IF jsonb_array_length(frozen) = 0 THEN RAISE EXCEPTION 'This mock has an empty section' USING ERRCODE = 'PT409'; END IF;
      segments := segments || jsonb_build_array(jsonb_build_object('type', 'questions', 'set_id', item.id, 'title', item.title, 'section_number', item.section_number, 'duration_seconds', duration, 'content_snapshot', public.ucat_question_set_content_snapshot(item.id)));
      marking := marking || frozen;
    END LOOP;
    IF jsonb_array_length(marking) = 0 THEN RAISE EXCEPTION 'This mock has no available questions' USING ERRCODE = 'PT409'; END IF;
    INSERT INTO public.ucat_live_student_mock_attempts(session_id, block_id, student_id, mock_id, segments, mock_content_snapshot, marking_snapshot, segment_deadline_at)
    VALUES (p_session_id, p_block_id, actor_id, block.resource_id, segments, public.ucat_mock_content_snapshot(block.resource_id), marking,
      CASE WHEN (segments->0->>'duration_seconds')::integer > 0 THEN now() + make_interval(secs => (segments->0->>'duration_seconds')::integer) ELSE NULL END)
    RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_segment', attempt.current_segment, 'segment_started_at', attempt.segment_started_at, 'segment_deadline_at', attempt.segment_deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'segments', attempt.segments);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_start_mock(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_start_mock(uuid,uuid,uuid) TO service_role;

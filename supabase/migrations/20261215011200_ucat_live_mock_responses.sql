CREATE FUNCTION public.ucat_live_student_mock_response(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_segment integer, p_question_id uuid, p_response jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE state jsonb; attempt public.ucat_live_student_mock_attempts%ROWTYPE; question jsonb; scheme text; placements jsonb;
BEGIN
  state := public.ucat_live_student_mock_transition(p_actor_user_id, p_session_id, p_block_id, NULL, false);
  SELECT * INTO attempt FROM public.ucat_live_student_mock_attempts WHERE id = (state->>'id')::uuid FOR UPDATE;
  IF attempt.completed_at IS NOT NULL OR p_expected_segment IS DISTINCT FROM attempt.current_segment
    OR attempt.segments->attempt.current_segment->>'type' IS DISTINCT FROM 'questions'
    OR (attempt.segment_deadline_at IS NOT NULL AND attempt.segment_deadline_at <= clock_timestamp()) THEN
    RAISE EXCEPTION 'Mock segment changed' USING ERRCODE = 'PT409';
  END IF;
  SELECT value INTO question FROM jsonb_array_elements(attempt.marking_snapshot)
  WHERE value->>'question_id' = p_question_id::text AND value->>'set_id' = attempt.segments->attempt.current_segment->>'set_id';
  IF question IS NULL THEN RAISE EXCEPTION 'Invalid mock question' USING ERRCODE = '22023'; END IF;
  IF p_response IS NOT NULL THEN
    scheme := question->>'answer_scheme';
    IF jsonb_typeof(p_response) IS DISTINCT FROM 'object' OR octet_length(p_response::text) > 8192 THEN
      RAISE EXCEPTION 'Invalid mock response' USING ERRCODE = '22023';
    END IF;
    IF p_response->>'kind' = 'single_select' AND scheme IN ('single_choice', 'situational_judgement_rating') THEN
      IF (SELECT count(*) FROM jsonb_object_keys(p_response)) <> 2 OR NOT p_response ? 'selectedOptionId'
        OR (p_response->'selectedOptionId' <> 'null'::jsonb AND (jsonb_typeof(p_response->'selectedOptionId') <> 'string'
          OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = p_response->>'selectedOptionId'))) THEN
        RAISE EXCEPTION 'Invalid mock response' USING ERRCODE = '22023';
      END IF;
    ELSIF p_response->>'kind' = 'placement' AND scheme IN ('decision_making_binary_placement', 'situational_judgement_most_least') THEN
      placements := p_response->'placements';
      IF (SELECT count(*) FROM jsonb_object_keys(p_response)) <> 2 OR jsonb_typeof(placements) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid mock response' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each(placements) entry WHERE jsonb_typeof(entry.value) <> 'string'
        OR (scheme = 'decision_making_binary_placement' AND entry.value #>> '{}' NOT IN ('yes', 'no'))
        OR (scheme = 'situational_judgement_most_least' AND entry.value #>> '{}' NOT IN ('most', 'least'))
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = entry.key))
        OR (scheme = 'situational_judgement_most_least' AND EXISTS (SELECT 1 FROM jsonb_each_text(placements) entry GROUP BY entry.value HAVING count(*) > 1)) THEN
        RAISE EXCEPTION 'Invalid mock response' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'Invalid mock response' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.ucat_live_student_mock_attempts SET current_question_id = p_question_id,
    responses = CASE WHEN p_response IS NULL THEN responses ELSE jsonb_set(responses,
      ARRAY[attempt.segments->attempt.current_segment->>'set_id'],
      COALESCE(responses->(attempt.segments->attempt.current_segment->>'set_id'), '{}'::jsonb) || jsonb_build_object(p_question_id::text, p_response), true) END
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_segment', attempt.current_segment, 'segment_started_at', attempt.segment_started_at, 'segment_deadline_at', attempt.segment_deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'segments', attempt.segments);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_response(uuid,uuid,uuid,integer,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_response(uuid,uuid,uuid,integer,uuid,jsonb) TO service_role;

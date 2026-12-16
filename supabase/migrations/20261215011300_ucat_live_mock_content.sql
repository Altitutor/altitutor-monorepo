CREATE FUNCTION public.ucat_live_student_mock_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_segment integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE state jsonb; attempt public.ucat_live_student_mock_attempts%ROWTYPE; set_id text;
BEGIN
  state := public.ucat_live_student_mock_transition(p_actor_user_id, p_session_id, p_block_id, NULL, false);
  SELECT * INTO attempt FROM public.ucat_live_student_mock_attempts WHERE id = (state->>'id')::uuid;
  IF attempt.completed_at IS NOT NULL OR p_expected_segment IS DISTINCT FROM attempt.current_segment
    OR attempt.segments->attempt.current_segment->>'type' IS DISTINCT FROM 'questions' THEN
    RAISE EXCEPTION 'Mock segment changed' USING ERRCODE = 'PT409';
  END IF;
  set_id := attempt.segments->attempt.current_segment->>'set_id';
  RETURN COALESCE((WITH frozen AS (
    SELECT question.value->'content_snapshot' AS content, question.ordinality AS position
    FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'set_id' = set_id
  ), stems AS (
    SELECT content->'stem' AS stem, min(position) AS position FROM frozen GROUP BY content->'stem'
  ) SELECT jsonb_agg(jsonb_build_object(
    'id', stems.stem->>'id', 'stem_text', stems.stem->'stemText', 'section_name', stems.stem->>'sectionName',
    'display_columns', stems.stem->'sectionDisplayColumns',
    'questions', (SELECT jsonb_agg(jsonb_build_object(
      'id', frozen.content->'question'->>'id', 'question_text', frozen.content->'question'->'questionText',
      'index', frozen.content->'question'->'index', 'response_type', frozen.content->'question'->>'responseType',
      'answer_scheme', frozen.content->'question'->>'answerScheme',
      'answer_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.value->>'id', 'answer_text', option.value->'answerText', 'index', option.value->'index') ORDER BY option.ordinality)
        FROM jsonb_array_elements(frozen.content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
    ) ORDER BY frozen.position) FROM frozen WHERE frozen.content->'stem' = stems.stem)
  ) ORDER BY stems.position) FROM stems), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_content(uuid,uuid,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_content(uuid,uuid,uuid,integer) TO service_role;

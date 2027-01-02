CREATE FUNCTION public.ucat_live_student_module_start_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  attempt public.ucat_live_student_question_attempts%ROWTYPE; frozen jsonb; resource_kind text; resource_id uuid;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT candidate.* INTO block FROM public.ucat_live_session_blocks candidate WHERE candidate.session_id = p_session_id AND candidate.id = p_block_id AND candidate.resource_kind = 'learning-module';
  IF NOT FOUND THEN RAISE EXCEPTION 'This block is not a learning module' USING ERRCODE = '22023'; END IF;
  SELECT student.id INTO actor_id FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
  WHERE student.user_id = p_actor_user_id FOR KEY SHARE OF assignment;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT * INTO attempt FROM public.ucat_live_student_question_attempts WHERE block_id = p_block_id AND student_id = actor_id AND module_block_id = p_module_block_id;
  IF NOT FOUND THEN
    SELECT item.block_type, CASE WHEN item.block_type = 'question' THEN item.question_id ELSE item.question_stem_id END INTO resource_kind, resource_id
      FROM public.ucat_learning_module_blocks item WHERE item.id = p_module_block_id AND item.learning_module_id = block.resource_id
        AND item.deleted_at IS NULL AND item.block_type IN ('question', 'question_stem');
    IF resource_id IS NULL THEN RAISE EXCEPTION 'This lesson question is unavailable' USING ERRCODE = 'PT409'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'question_id', question.id, 'response_type', question.response_type, 'answer_scheme', question.answer_scheme,
      'section_name', section.name, 'content_snapshot', public.ucat_question_content_snapshot(question.id),
      'options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.id, 'index', option.index, 'answer_key_value', option.answer_key_value)
        ORDER BY option.index, option.id) FROM public.question_answer_options option
        WHERE option.question_id = question.id AND option.deleted_at IS NULL), '[]'::jsonb)
    ) ORDER BY question.index, question.id), '[]'::jsonb) INTO frozen
    FROM public.ucat_questions question
    JOIN public.question_stems stem ON stem.id = question.question_stem_id AND stem.deleted_at IS NULL
    JOIN public.ucat_sections section ON section.id = stem.section_id
    WHERE question.deleted_at IS NULL AND ((resource_kind = 'question' AND question.id = resource_id)
      OR (resource_kind = 'question_stem' AND question.question_stem_id = resource_id));
    IF jsonb_array_length(frozen) = 0 THEN RAISE EXCEPTION 'This block has no available questions' USING ERRCODE = 'PT409'; END IF;
    INSERT INTO public.ucat_live_student_question_attempts (session_id, block_id, module_block_id, module_question_kind, student_id, marking_snapshot)
    VALUES (p_session_id, p_block_id, p_module_block_id, resource_kind, actor_id, frozen) RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses,
    'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_start_questions(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_start_questions(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_questions_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT attempt.marking_snapshot INTO snapshot
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.session_id = live.session_id
  JOIN public.students student ON student.id = attempt.student_id
  WHERE live.session_id = p_session_id AND live.ended_at IS NULL AND block.id = p_block_id
    AND block.resource_kind = 'learning-module' AND attempt.module_block_id = p_module_block_id AND student.user_id = p_actor_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions are not active or started' USING ERRCODE = 'PT409'; END IF;
  RETURN COALESCE((WITH frozen AS (
    SELECT question.value->'content_snapshot' AS content, question.ordinality AS position
    FROM jsonb_array_elements(snapshot) WITH ORDINALITY question(value, ordinality)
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
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_content(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_content(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_save_question_response(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_question_id uuid, p_response jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_question_attempts%ROWTYPE; question jsonb; scheme text; placements jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id = p_module_block_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions have not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN RAISE EXCEPTION 'These questions are complete' USING ERRCODE = 'PT409'; END IF;
  SELECT value INTO question FROM jsonb_array_elements(attempt.marking_snapshot) WHERE value->>'question_id' = p_question_id::text;
  scheme := question->>'answer_scheme';
  IF question IS NULL OR jsonb_typeof(p_response) IS DISTINCT FROM 'object' OR octet_length(p_response::text) > 8192 THEN
    RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
  END IF;
  IF p_response->>'kind' = 'single_select' AND scheme IN ('single_choice', 'situational_judgement_rating') THEN
    IF (SELECT count(*) FROM jsonb_object_keys(p_response)) <> 2 OR NOT p_response ? 'selectedOptionId'
      OR (p_response->'selectedOptionId' <> 'null'::jsonb AND (jsonb_typeof(p_response->'selectedOptionId') <> 'string'
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = p_response->>'selectedOptionId'))) THEN
      RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
    END IF;
  ELSIF p_response->>'kind' = 'placement' AND scheme IN ('decision_making_binary_placement', 'situational_judgement_most_least') THEN
    placements := p_response->'placements';
    IF (SELECT count(*) FROM jsonb_object_keys(p_response)) <> 2 OR jsonb_typeof(placements) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(placements) entry WHERE jsonb_typeof(entry.value) <> 'string'
      OR (scheme = 'decision_making_binary_placement' AND entry.value #>> '{}' NOT IN ('yes', 'no'))
      OR (scheme = 'situational_judgement_most_least' AND entry.value #>> '{}' NOT IN ('most', 'least'))
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = entry.key))
      OR (scheme = 'situational_judgement_most_least' AND EXISTS (SELECT 1 FROM jsonb_each_text(placements) entry GROUP BY entry.value HAVING count(*) > 1)) THEN
      RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_question_attempts SET current_question_id = p_question_id,
    responses = jsonb_set(responses, ARRAY[p_question_id::text], p_response, true)
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses,
    'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_save_question_response(uuid, uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_save_question_response(uuid, uuid, uuid, uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_move_direct_question(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_question_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409'; END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id = p_module_block_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions have not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN RAISE EXCEPTION 'These questions are complete' USING ERRCODE = 'PT409'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE question->>'question_id' = p_question_id::text) THEN RAISE EXCEPTION 'Invalid question' USING ERRCODE = '22023'; END IF;
  UPDATE public.ucat_live_student_question_attempts SET current_question_id = p_question_id WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_move_direct_question(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_move_direct_question(uuid, uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_finish_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id = p_module_block_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions have not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NULL AND (live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id) THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.completed_at IS NULL THEN UPDATE public.ucat_live_student_question_attempts SET completed_at = now() WHERE id = attempt.id RETURNING * INTO attempt; END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_finish_questions(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_finish_questions(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_questions_marking(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id = p_module_block_id;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'These questions are not complete' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('student_id', attempt.student_id, 'marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_questions_marking(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_questions_marking(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_score_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_score numeric, p_total numeric, p_question_scores jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id = p_module_block_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'These questions are not complete' USING ERRCODE = 'PT409'; END IF;
  IF p_score IS NULL OR p_total IS NULL OR p_score < 0 OR p_total <= 0 OR p_score > p_total THEN RAISE EXCEPTION 'Invalid question scores' USING ERRCODE = '22023'; END IF;
  IF attempt.score_points IS NOT NULL AND (attempt.score_points <> p_score OR attempt.total_points <> p_total) THEN RAISE EXCEPTION 'The question score is already recorded' USING ERRCODE = 'PT409'; END IF;
  IF jsonb_typeof(p_question_scores) IS DISTINCT FROM 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(p_question_scores)) <> jsonb_array_length(attempt.marking_snapshot)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE jsonb_typeof(p_question_scores -> (question->>'question_id')) IS DISTINCT FROM 'number')
    OR EXISTS (SELECT 1 FROM jsonb_each_text(p_question_scores) WHERE value::numeric < 0)
    OR (SELECT COALESCE(sum(value::numeric), 0) FROM jsonb_each_text(p_question_scores)) <> p_score THEN
    RAISE EXCEPTION 'Invalid question scores' USING ERRCODE = '22023';
  END IF;
  IF attempt.score_points IS NULL THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question
      WHERE (attempt.responses -> (question->>'question_id')->>'kind' = 'single_select' AND attempt.responses -> (question->>'question_id')->>'selectedOptionId' IS NOT NULL)
        OR (attempt.responses -> (question->>'question_id')->>'kind' = 'placement' AND jsonb_typeof(attempt.responses -> (question->>'question_id')->'placements') = 'object'
          AND attempt.responses -> (question->>'question_id')->'placements' <> '{}'::jsonb)) THEN
      INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, stems_snapshot, score_points, total_points, question_count, started_at, completed_at, unlimited, live_session_id, live_block_id)
      SELECT attempt.id, attempt.student_id, (first_question->'content_snapshot'->'stem'->>'sectionId')::uuid,
        CASE first_question->'content_snapshot'->'stem'->>'sectionNumber' WHEN '1' THEN 'verbal_reasoning' WHEN '2' THEN 'decision_making' WHEN '3' THEN 'quantitative_reasoning' WHEN '4' THEN 'situational_judgement' END,
        jsonb_build_array(jsonb_build_object(
          'id', first_question->'content_snapshot'->'stem'->>'id', 'questionSetId', '',
          'sectionName', first_question->'content_snapshot'->'stem'->>'sectionName',
          'sectionDisplayColumns', first_question->'content_snapshot'->'stem'->'sectionDisplayColumns',
          'stemText', '', 'stemJson', first_question->'content_snapshot'->'stem'->'stemText',
          'questions', (SELECT jsonb_agg(jsonb_build_object(
            'id', question->>'question_id', 'index', question->'content_snapshot'->'question'->'index',
            'questionText', '', 'questionJson', question->'content_snapshot'->'question'->'questionText',
            'responseType', question->'content_snapshot'->'question'->>'responseType',
            'answerScheme', question->>'answer_scheme',
            'answerExplanationJson', question->'content_snapshot'->'question'->'answerExplanation',
            'options', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', option->>'id', 'index', option->'index', 'text', '', 'textJson', option->'answerText', 'answerKeyValue', option->'answerKeyValue', 'answerExplanationJson', option->'answerExplanation') ORDER BY (option->>'index')::integer), '[]'::jsonb)
              FROM jsonb_array_elements(question->'content_snapshot'->'answerOptions') option)
          ) ORDER BY ord) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY AS questions(question, ord))
        )), p_score, p_total, jsonb_array_length(attempt.marking_snapshot), attempt.started_at, NULL, false, attempt.session_id, attempt.block_id
      FROM (SELECT attempt.marking_snapshot->0 AS first_question) snapshot;
    END IF;
    INSERT INTO public.student_question_attempts (student_id, student_practice_session_id, question_id, answer_snapshot, score, is_submitted, attempted_at, was_timed, mode, content_snapshot, live_session_id, live_block_id, live_question_attempt_id)
    SELECT attempt.student_id, attempt.id, (question->>'question_id')::uuid,
      jsonb_build_object('type', 'ucat_response_v1', 'questionId', question->>'question_id', 'answerScheme', question->>'answer_scheme', 'response', attempt.responses -> (question->>'question_id')),
      (p_question_scores ->> (question->>'question_id'))::numeric, true, attempt.started_at, false,
      attempt.module_question_kind,
      question->'content_snapshot', attempt.session_id, attempt.block_id, attempt.id
    FROM jsonb_array_elements(attempt.marking_snapshot) question
    WHERE (attempt.responses -> (question->>'question_id')->>'kind' = 'single_select' AND attempt.responses -> (question->>'question_id')->>'selectedOptionId' IS NOT NULL)
      OR (attempt.responses -> (question->>'question_id')->>'kind' = 'placement' AND jsonb_typeof(attempt.responses -> (question->>'question_id')->'placements') = 'object'
        AND attempt.responses -> (question->>'question_id')->'placements' <> '{}'::jsonb);
    UPDATE public.student_practice_sessions SET completed_at = attempt.completed_at WHERE id = attempt.id;
    UPDATE public.ucat_live_student_question_attempts SET score_points = p_score, total_points = p_total WHERE id = attempt.id RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_score_questions(uuid, uuid, uuid, uuid, numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_score_questions(uuid, uuid, uuid, uuid, numeric, numeric, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_question_state(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_sessions live JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
    WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL AND block.id = p_block_id AND block.resource_kind = 'learning-module') THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses,
    'score_points', attempt.score_points, 'total_points', attempt.total_points)
  INTO result FROM public.ucat_live_student_question_attempts attempt
  JOIN public.students student ON student.id = attempt.student_id
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.module_block_id = p_module_block_id AND student.user_id = p_actor_user_id;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_question_state(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_question_state(uuid, uuid, uuid, uuid) TO service_role;

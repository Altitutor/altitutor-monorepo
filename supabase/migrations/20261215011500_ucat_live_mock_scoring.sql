ALTER TABLE public.ucat_live_student_mock_attempts ADD COLUMN published_mock_id uuid REFERENCES public.student_ucat_mock_attempts(id);
ALTER TABLE public.student_ucat_mock_attempts ADD COLUMN live_session_id uuid REFERENCES public.sessions(id), ADD COLUMN live_block_id uuid REFERENCES public.ucat_live_session_blocks(id);
CREATE UNIQUE INDEX student_ucat_mock_attempts_live_block_student_idx ON public.student_ucat_mock_attempts(live_block_id, student_id) WHERE live_block_id IS NOT NULL;

CREATE FUNCTION public.ucat_live_mock_set_frozen_timing()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE frozen_seconds integer;
BEGIN
  IF NEW.live_session_id IS NULL OR NEW.student_ucat_mock_attempt_id IS NULL THEN RETURN NEW; END IF;
  frozen_seconds := NULLIF((NEW.content_snapshot->>'timeLimitSeconds')::integer, 0);
  NEW.set_time_limit_seconds := frozen_seconds;
  NEW.set_time_limit_at_exam_speed_seconds := frozen_seconds;
  NEW.set_speed := CASE WHEN frozen_seconds IS NOT NULL THEN 1 ELSE NULL END;
  NEW.effective_timing_mode := CASE WHEN frozen_seconds IS NOT NULL THEN 'pace'::public.ucat_question_set_timing_mode ELSE 'untimed'::public.ucat_question_set_timing_mode END;
  NEW.effective_pace_multiplier := CASE WHEN frozen_seconds IS NOT NULL THEN 1 ELSE NULL END;
  NEW.was_timed := frozen_seconds IS NOT NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_mock_set_frozen_timing() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER zz_ucat_live_mock_set_frozen_timing BEFORE INSERT ON public.student_question_set_attempts
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_mock_set_frozen_timing();

CREATE FUNCTION public.ucat_live_student_mock_marking(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_mock_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_mock_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.session_id = existing.session_id AND assignment.student_id = student.id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR KEY SHARE OF assignment;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'This mock is not complete' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('student_id', attempt.student_id, 'marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses, 'segments', attempt.segments);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_marking(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_marking(uuid,uuid,uuid) TO service_role;

ALTER TABLE public.ucat_live_student_mock_attempts ADD COLUMN scored_sections jsonb;

CREATE FUNCTION public.ucat_live_student_mock_record_score(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_sections jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_mock_attempts%ROWTYPE; segment jsonb; section_score jsonb; set_attempt_id uuid;
  set_score numeric; set_total numeric; set_scaled numeric; version text; set_id text; question_count integer;
  overall_score numeric := 0; overall_total numeric := 0; overall_scaled numeric := 0; scaled_complete boolean := true; scaled_sections integer := 0;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_mock_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.session_id = existing.session_id AND assignment.student_id = student.id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'This mock is not complete' USING ERRCODE = 'PT409'; END IF;
  IF attempt.published_mock_id IS NOT NULL THEN
    IF attempt.scored_sections IS DISTINCT FROM p_sections THEN RAISE EXCEPTION 'The live mock score is already recorded' USING ERRCODE = 'PT409'; END IF;
    RETURN jsonb_build_object('id', attempt.id, 'published_mock_id', attempt.published_mock_id);
  END IF;
  IF jsonb_typeof(p_sections) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sections) <> (SELECT count(*) FROM jsonb_array_elements(attempt.segments) s WHERE s->>'type' = 'questions') THEN
    RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.student_ucat_mock_attempts(id, student_id, ucat_mock_id, attempted_at, completed_at, content_snapshot, live_session_id, live_block_id, mock_time_limit_seconds, mock_time_limit_at_exam_speed_seconds, was_timed)
  SELECT attempt.id, attempt.student_id, attempt.mock_id, attempt.started_at, NULL, attempt.mock_content_snapshot, attempt.session_id, attempt.block_id,
    NULLIF(sum(NULLIF((value->'content_snapshot'->>'timeLimitSeconds')::integer, 0)), 0)::integer,
    NULLIF(sum(NULLIF((value->'content_snapshot'->>'timeLimitSeconds')::integer, 0)), 0)::integer,
    COALESCE(sum(NULLIF((value->'content_snapshot'->>'timeLimitSeconds')::integer, 0)), 0) > 0
  FROM jsonb_array_elements(attempt.segments) WHERE value->>'type' = 'questions';
  FOR segment IN SELECT value FROM jsonb_array_elements(attempt.segments) WHERE value->>'type' = 'questions' LOOP
    set_id := segment->>'set_id';
    IF (SELECT count(*) FROM jsonb_array_elements(p_sections) item WHERE item->>'set_id' = set_id) <> 1 THEN
      RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023';
    END IF;
    SELECT item INTO section_score FROM jsonb_array_elements(p_sections) item WHERE item->>'set_id' = set_id;
    IF jsonb_typeof(section_score->'score') IS DISTINCT FROM 'number' OR jsonb_typeof(section_score->'total') IS DISTINCT FROM 'number'
      OR jsonb_typeof(section_score->'question_scores') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023';
    END IF;
    set_score := (section_score->>'score')::numeric; set_total := (section_score->>'total')::numeric;
    IF set_score < 0 OR set_total <= 0 OR set_score > set_total THEN RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023'; END IF;
    IF section_score->'scaled_score' <> 'null'::jsonb AND jsonb_typeof(section_score->'scaled_score') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023';
    END IF;
    set_scaled := (section_score->>'scaled_score')::numeric; version := section_score->>'scoring_model_version';
    IF (set_scaled IS NULL) <> (version IS NULL) OR (set_scaled IS NOT NULL AND (set_scaled < 300 OR set_scaled > 900)) THEN
      RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023';
    END IF;
    SELECT count(*) INTO question_count FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE question->>'set_id' = set_id;
    IF (SELECT count(*) FROM jsonb_object_keys(section_score->'question_scores')) <> question_count
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE question->>'set_id' = set_id
        AND jsonb_typeof(section_score->'question_scores'->(question->>'question_id')) IS DISTINCT FROM 'number')
      OR (SELECT COALESCE(sum(value::numeric), 0) FROM jsonb_each_text(section_score->'question_scores')) <> set_score THEN
      RAISE EXCEPTION 'Invalid live mock scores' USING ERRCODE = '22023';
    END IF;
    set_attempt_id := gen_random_uuid();
    INSERT INTO public.student_question_set_attempts(id, student_id, question_set_id, student_ucat_mock_attempt_id, attempted_at, content_snapshot, live_session_id)
    VALUES (set_attempt_id, attempt.student_id, set_id::uuid, attempt.id, attempt.started_at, segment->'content_snapshot', attempt.session_id);
    INSERT INTO public.student_question_attempts(student_id, student_question_set_attempt_id, question_id, answer_snapshot, score, is_submitted, attempted_at, was_timed, mode, content_snapshot)
    SELECT attempt.student_id, set_attempt_id, (question->>'question_id')::uuid,
      jsonb_build_object('type', 'ucat_response_v1', 'questionId', question->>'question_id', 'answerScheme', question->>'answer_scheme',
        'response', COALESCE(attempt.responses->set_id->(question->>'question_id'), CASE WHEN question->>'response_type' = 'drag_and_drop'
          THEN '{"kind":"placement","placements":{}}'::jsonb ELSE '{"kind":"single_select","selectedOptionId":null}'::jsonb END)),
      (section_score->'question_scores'->>(question->>'question_id'))::numeric, true, attempt.started_at,
      COALESCE((segment->>'duration_seconds')::integer, 0) > 0, 'set', question->'content_snapshot'
    FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE question->>'set_id' = set_id;
    UPDATE public.student_question_set_attempts SET completed_at = attempt.completed_at, score_points = set_score, total_points = set_total,
      scaled_score = set_scaled, scoring_model_version = version
    WHERE id = set_attempt_id;
    IF (segment->>'section_number')::integer <> 4 THEN
      overall_score := overall_score + set_score; overall_total := overall_total + set_total; scaled_sections := scaled_sections + 1;
      IF set_scaled IS NULL THEN scaled_complete := false; ELSE overall_scaled := overall_scaled + set_scaled; END IF;
    END IF;
  END LOOP;
  UPDATE public.student_ucat_mock_attempts SET completed_at = attempt.completed_at, score_points = CASE WHEN overall_total > 0 THEN overall_score END,
    total_points = NULLIF(overall_total, 0), scaled_score = CASE WHEN scaled_complete AND scaled_sections > 0 THEN overall_scaled END,
    scoring_model_version = CASE WHEN scaled_complete AND scaled_sections > 0 THEN (SELECT value->>'scoring_model_version' FROM jsonb_array_elements(p_sections) WHERE value->>'scoring_model_version' IS NOT NULL LIMIT 1) END,
    time_taken = GREATEST(0, floor(extract(epoch FROM attempt.completed_at - attempt.started_at))::integer)
  WHERE id = attempt.id;
  UPDATE public.ucat_live_student_mock_attempts SET published_mock_id = id, scored_sections = p_sections WHERE id = attempt.id;
  RETURN jsonb_build_object('id', attempt.id, 'published_mock_id', attempt.id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_mock_record_score(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_mock_record_score(uuid,uuid,uuid,jsonb) TO service_role;

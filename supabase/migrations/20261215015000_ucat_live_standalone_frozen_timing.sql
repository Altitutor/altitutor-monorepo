ALTER TABLE public.student_question_set_attempts
  ALTER COLUMN effective_timing_mode DROP NOT NULL,
  DROP CONSTRAINT student_question_set_attempts_effective_timing_check,
  ADD CONSTRAINT student_question_set_attempts_effective_timing_check CHECK (
    (effective_timing_mode = 'pace' AND effective_pace_multiplier > 0 AND set_time_limit_seconds > 0)
    OR (effective_timing_mode = 'fixed' AND effective_pace_multiplier IS NULL AND set_time_limit_seconds > 0)
    OR (effective_timing_mode = 'untimed' AND effective_pace_multiplier IS NULL AND set_time_limit_seconds IS NULL)
    OR (effective_timing_mode IS NULL AND live_session_id IS NOT NULL AND live_block_id IS NOT NULL
      AND student_ucat_mock_attempt_id IS NULL AND effective_pace_multiplier IS NULL AND set_time_limit_seconds IS NULL)
  ),
  ADD CONSTRAINT student_question_set_attempts_known_timing_mode_check CHECK (
    effective_timing_mode IS NOT NULL OR (live_session_id IS NOT NULL AND live_block_id IS NOT NULL
      AND student_ucat_mock_attempt_id IS NULL AND effective_pace_multiplier IS NULL AND set_time_limit_seconds IS NULL)
  );

CREATE FUNCTION public.ucat_live_set_capture_exam_timing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.set_content_snapshot := NEW.set_content_snapshot || jsonb_build_object(
    'liveExamTimeSeconds', public.ucat_question_set_exam_time_seconds(NEW.question_set_id)
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_set_capture_exam_timing() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_set_capture_exam_timing BEFORE INSERT ON public.ucat_live_student_set_attempts
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_set_capture_exam_timing();

CREATE FUNCTION public.ucat_live_standalone_set_frozen_timing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  live_attempt public.ucat_live_student_set_attempts%ROWTYPE;
  snapshot jsonb;
  mode text;
  seconds integer;
  pace numeric;
  exam_seconds integer;
BEGIN
  IF NEW.live_session_id IS NULL OR NEW.live_block_id IS NULL OR NEW.student_ucat_mock_attempt_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO live_attempt FROM public.ucat_live_student_set_attempts
  WHERE id = NEW.id AND session_id = NEW.live_session_id AND block_id = NEW.live_block_id
    AND student_id = NEW.student_id AND question_set_id = NEW.question_set_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  snapshot := live_attempt.set_content_snapshot;
  mode := snapshot->>'timingMode';
  IF jsonb_typeof(snapshot->'timeLimitSeconds') = 'number' THEN
    IF snapshot->>'timeLimitSeconds' ~ '^[0-9]{1,10}$'
      AND (snapshot->>'timeLimitSeconds')::numeric <= 2147483647 THEN
      seconds := (snapshot->>'timeLimitSeconds')::integer;
    END IF;
  END IF;
  IF jsonb_typeof(snapshot->'paceMultiplier') = 'number' THEN
    pace := (snapshot->>'paceMultiplier')::numeric;
  END IF;
  IF jsonb_typeof(snapshot->'liveExamTimeSeconds') = 'number' THEN
    IF snapshot->>'liveExamTimeSeconds' ~ '^[0-9]{1,10}$'
      AND (snapshot->>'liveExamTimeSeconds')::numeric <= 2147483647 THEN
      exam_seconds := (snapshot->>'liveExamTimeSeconds')::integer;
    END IF;
  END IF;
  IF (snapshot->>'schemaVersion' = '2') AND (
    (mode = 'untimed' AND snapshot->'timeLimitSeconds' = 'null'::jsonb AND live_attempt.deadline_at IS NULL)
    OR (mode = 'fixed' AND seconds > 0 AND live_attempt.deadline_at = live_attempt.started_at + make_interval(secs => seconds))
    OR (mode = 'pace' AND seconds > 0 AND pace > 0 AND live_attempt.deadline_at = live_attempt.started_at + make_interval(secs => seconds))
  ) THEN
    NEW.effective_timing_mode := mode::public.ucat_question_set_timing_mode;
    NEW.effective_pace_multiplier := CASE WHEN mode = 'pace' THEN pace ELSE NULL END;
    NEW.set_time_limit_seconds := seconds;
    NEW.set_time_limit_at_exam_speed_seconds := exam_seconds;
    NEW.set_speed := CASE WHEN seconds > 0 AND exam_seconds > 0 THEN exam_seconds::numeric / seconds ELSE NULL END;
  ELSE
    NEW.effective_timing_mode := NULL;
    NEW.effective_pace_multiplier := NULL;
    NEW.set_time_limit_seconds := NULL;
    NEW.set_time_limit_at_exam_speed_seconds := NULL;
    NEW.set_speed := NULL;
  END IF;
  NEW.was_timed := live_attempt.deadline_at IS NOT NULL;
  NEW.student_set_speed := NULL;
  NEW.student_exam_speed := NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_standalone_set_frozen_timing() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER zzz_ucat_live_standalone_set_frozen_timing BEFORE INSERT ON public.student_question_set_attempts
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_standalone_set_frozen_timing();

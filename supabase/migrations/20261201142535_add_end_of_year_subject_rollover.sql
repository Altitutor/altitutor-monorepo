ALTER TABLE public.subjects
  ADD COLUMN prerequisite_subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD CONSTRAINT subjects_prerequisite_is_different CHECK (prerequisite_subject_id <> id);

CREATE INDEX subjects_prerequisite_subject_id_idx
  ON public.subjects (prerequisite_subject_id) WHERE prerequisite_subject_id IS NOT NULL;

CREATE FUNCTION private.guard_subject_prerequisite_cycle()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.prerequisite_subject_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Serialise prerequisite changes so reciprocal edits cannot both succeed.
  PERFORM pg_catalog.pg_advisory_xact_lock(490, 1);
  IF EXISTS (
    WITH RECURSIVE prerequisites(id) AS (
      SELECT NEW.prerequisite_subject_id
      UNION
      SELECT subject.prerequisite_subject_id
      FROM prerequisites
      JOIN public.subjects subject ON subject.id = prerequisites.id
      WHERE subject.prerequisite_subject_id IS NOT NULL
    )
    SELECT 1 FROM prerequisites WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'A subject prerequisite cannot form a cycle.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER subjects_guard_prerequisite_cycle
  BEFORE INSERT OR UPDATE OF prerequisite_subject_id ON public.subjects
  FOR EACH ROW EXECUTE FUNCTION private.guard_subject_prerequisite_cycle();

CREATE TABLE private.subject_rollover_decisions (
  source_year integer NOT NULL,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  source_subject_id uuid NOT NULL,
  next_subject_id uuid NOT NULL,
  applied_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_year, student_id, source_subject_id)
);

CREATE INDEX subject_rollover_decisions_student_idx ON private.subject_rollover_decisions (student_id);
ALTER TABLE private.subject_rollover_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.subject_rollover_decisions FROM PUBLIC, anon, authenticated;

-- Prefer the last active lesson in the source year as the cohort cutoff.
-- A class whose sessions have not been materialised uses its local end date.
CREATE FUNCTION private.subject_rollover_sources(p_source_year integer)
RETURNS TABLE (student_id uuid, source_subject_id uuid)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  WITH source_classes AS (
    SELECT class.id, class.subject_id, class.schedule_timezone,
      GREATEST(class.session_start_date, make_date(p_source_year, 1, 1)) AS first_date,
      LEAST(class.session_end_date, make_date(p_source_year, 12, 31)) AS last_date
    FROM public.classes class
    JOIN public.subjects subject ON subject.id = class.subject_id AND subject.deleted_at IS NULL
    WHERE class.deleted_at IS NULL AND class.session_type = 'CLASS'
      AND class.session_start_date <= make_date(p_source_year, 12, 31)
      AND class.session_end_date >= make_date(p_source_year, 1, 1)
  ), class_cutoffs AS MATERIALIZED (
    SELECT class.id, class.subject_id,
      COALESCE((
        SELECT max(session.start_at)
        FROM public.sessions session
        WHERE session.class_id = class.id AND session.status = 'ACTIVE'
          AND session.deleted_at IS NULL AND session.calendar_tombstone_until IS NULL
          AND session.start_at >= (class.first_date::timestamp AT TIME ZONE class.schedule_timezone)
          AND session.start_at < ((class.last_date + 1)::timestamp AT TIME ZONE class.schedule_timezone)
      ), ((class.last_date + 1)::timestamp AT TIME ZONE class.schedule_timezone) - interval '1 microsecond')
      AS cutoff
    FROM source_classes class
  )
  SELECT DISTINCT enrolment.student_id, class.subject_id
  FROM public.classes_students enrolment
  JOIN class_cutoffs class ON class.id = enrolment.class_id
  JOIN public.students student ON student.id = enrolment.student_id
  WHERE student.status = 'ACTIVE' AND student.deleted_at IS NULL
    AND enrolment.enrolled_at <= class.cutoff
    AND (enrolment.unenrolled_at IS NULL OR enrolment.unenrolled_at > class.cutoff);
$$;

CREATE FUNCTION public.preview_subject_rollover(p_source_year integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'Only active AdminStaff may preview subject rollover.' USING ERRCODE = '42501';
  END IF;
  IF p_source_year IS NULL OR p_source_year NOT BETWEEN 2000
    AND extract(year FROM now() AT TIME ZONE 'Australia/Adelaide') THEN
    RAISE EXCEPTION 'Select a valid source year.' USING ERRCODE = '22023';
  END IF;

  RETURN (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'studentId', student.id,
      'studentName', concat_ws(' ', student.first_name, student.last_name),
      'yearLevel', student.year_level,
      'sourceSubjectId', source.id,
      'sourceSubjectName', COALESCE(source.long_name, source.name),
      'nextSubjects', COALESCE(successors.options, '[]'::jsonb),
      'appliedSubjectId', decision.next_subject_id,
      'appliedSubjectName', COALESCE(applied.long_name, applied.name)
    ) ORDER BY student.last_name, student.first_name, student.id, source.name, source.id), '[]'::jsonb)
    FROM public.students student
    LEFT JOIN private.subject_rollover_sources(p_source_year) eligibility ON eligibility.student_id = student.id
    LEFT JOIN public.subjects source ON source.id = eligibility.source_subject_id
    LEFT JOIN private.subject_rollover_decisions decision
      ON decision.source_year = p_source_year AND decision.student_id = student.id
      AND decision.source_subject_id = source.id
    LEFT JOIN public.subjects applied ON applied.id = decision.next_subject_id
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id', subject.id, 'name', COALESCE(subject.long_name, subject.name))
        ORDER BY COALESCE(subject.long_name, subject.name), subject.id) AS options
      FROM public.subjects subject
      WHERE subject.prerequisite_subject_id = source.id AND subject.deleted_at IS NULL
    ) successors ON true
    WHERE student.status = 'ACTIVE' AND student.deleted_at IS NULL
  );
END;
$$;

CREATE FUNCTION public.apply_subject_rollover(p_source_year integer, p_choices jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_staff_id uuid := (SELECT public.current_staff_id());
  v_count integer;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR v_staff_id IS NULL THEN
    RAISE EXCEPTION 'Only active AdminStaff may apply subject rollover.' USING ERRCODE = '42501';
  END IF;
  IF p_source_year IS NULL OR p_source_year NOT BETWEEN 2000
    AND extract(year FROM now() AT TIME ZONE 'Australia/Adelaide') THEN
    RAISE EXCEPTION 'Select a valid source year.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Expected a list of subject choices.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_choices) = 0 THEN
    RAISE EXCEPTION 'Select at least one subject to roll over.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_choices) AS choice(student_id uuid, source_subject_id uuid, next_subject_id uuid)
    GROUP BY student_id, source_subject_id
    HAVING count(*) > 1 OR student_id IS NULL OR source_subject_id IS NULL OR bool_or(next_subject_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'Each student and source subject must have one valid choice.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(490, p_source_year);
  -- Match the row lock taken by the normal class-enrolment and discontinuation operations.
  PERFORM 1 FROM public.students student
  JOIN (
    SELECT DISTINCT student_id FROM jsonb_to_recordset(p_choices) AS choice(student_id uuid)
  ) selected ON selected.student_id = student.id
  ORDER BY student.id FOR UPDATE OF student;

  LOCK TABLE public.subjects IN SHARE MODE;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_choices) AS choice(
      student_id uuid, source_subject_id uuid, next_subject_id uuid, reviewed_subject_ids uuid[]
    )
    LEFT JOIN private.subject_rollover_decisions decision
      ON decision.source_year = p_source_year AND decision.student_id = choice.student_id
      AND decision.source_subject_id = choice.source_subject_id
    LEFT JOIN private.subject_rollover_sources(p_source_year) source
      ON source.student_id = choice.student_id AND source.source_subject_id = choice.source_subject_id
    LEFT JOIN public.subjects successor
      ON successor.id = choice.next_subject_id AND successor.prerequisite_subject_id = choice.source_subject_id
      AND successor.deleted_at IS NULL
    WHERE (decision.next_subject_id IS NOT NULL AND decision.next_subject_id <> choice.next_subject_id)
       OR (decision.next_subject_id IS NULL AND (
         source.student_id IS NULL OR successor.id IS NULL OR
         ARRAY(
           SELECT subject.id FROM public.subjects subject
           WHERE subject.prerequisite_subject_id = choice.source_subject_id AND subject.deleted_at IS NULL
           ORDER BY subject.id
         ) IS DISTINCT FROM choice.reviewed_subject_ids
       ))
  ) THEN
    RAISE EXCEPTION 'The rollover preview is out of date. Refresh it and review your choices again.'
      USING ERRCODE = '40001';
  END IF;

  WITH applied AS (
    INSERT INTO private.subject_rollover_decisions (
      source_year, student_id, source_subject_id, next_subject_id, applied_by
    )
    SELECT p_source_year, choice.student_id, choice.source_subject_id, choice.next_subject_id, v_staff_id
    FROM jsonb_to_recordset(p_choices) AS choice(student_id uuid, source_subject_id uuid, next_subject_id uuid)
    ON CONFLICT (source_year, student_id, source_subject_id) DO NOTHING
    RETURNING student_id, next_subject_id
  ), subjects_assigned AS (
    INSERT INTO public.students_subjects (student_id, subject_id, created_by)
    SELECT DISTINCT student_id, next_subject_id, v_staff_id FROM applied
    ON CONFLICT (student_id, subject_id) DO NOTHING
  )
  SELECT count(*) INTO v_count FROM applied;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.preview_subject_rollover(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_subject_rollover(integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_subject_rollover(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subject_rollover(integer, jsonb) TO authenticated;

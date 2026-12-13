ALTER TABLE private.subject_rollover_decisions
  DROP CONSTRAINT subject_rollover_decisions_pkey,
  ADD PRIMARY KEY (source_year, student_id, source_subject_id, next_subject_id);

CREATE OR REPLACE FUNCTION public.preview_subject_rollover(p_source_year integer)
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
      'appliedSubjects', COALESCE(applied.subjects, '[]'::jsonb)
    ) ORDER BY student.last_name, student.first_name, student.id, source.name, source.id), '[]'::jsonb)
    FROM public.students student
    LEFT JOIN private.subject_rollover_sources(p_source_year) eligibility ON eligibility.student_id = student.id
    LEFT JOIN public.subjects source ON source.id = eligibility.source_subject_id
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'id', decision.next_subject_id, 'name', COALESCE(subject.long_name, subject.name)
      ) ORDER BY COALESCE(subject.long_name, subject.name), decision.next_subject_id) AS subjects
      FROM private.subject_rollover_decisions decision
      LEFT JOIN public.subjects subject ON subject.id = decision.next_subject_id
      WHERE decision.source_year = p_source_year AND decision.student_id = student.id
        AND decision.source_subject_id = source.id
    ) applied ON true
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

CREATE OR REPLACE FUNCTION public.apply_subject_rollover(p_source_year integer, p_choices jsonb)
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
    GROUP BY student_id, source_subject_id, next_subject_id
    HAVING count(*) > 1 OR student_id IS NULL OR source_subject_id IS NULL OR next_subject_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Each selected successor must be valid and selected only once.' USING ERRCODE = '22023';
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
    WITH requested AS MATERIALIZED (
      SELECT student_id, source_subject_id, next_subject_id, reviewed_subject_ids
      FROM jsonb_to_recordset(p_choices) AS choice(
        student_id uuid, source_subject_id uuid, next_subject_id uuid, reviewed_subject_ids uuid[]
      )
    ), requested_sets AS (
      SELECT student_id, source_subject_id, array_agg(next_subject_id ORDER BY next_subject_id) AS subjects
      FROM requested
      GROUP BY student_id, source_subject_id
    ), eligible_sources AS MATERIALIZED (
      SELECT student_id, source_subject_id FROM private.subject_rollover_sources(p_source_year)
    )
    SELECT 1
    FROM requested_sets selection
    LEFT JOIN eligible_sources source USING (student_id, source_subject_id)
    CROSS JOIN LATERAL (
      SELECT array_agg(decision.next_subject_id ORDER BY decision.next_subject_id) AS subjects
      FROM private.subject_rollover_decisions decision
      WHERE decision.source_year = p_source_year AND decision.student_id = selection.student_id
        AND decision.source_subject_id = selection.source_subject_id
    ) applied
    CROSS JOIN LATERAL (
      SELECT ARRAY(
        SELECT subject.id FROM public.subjects subject
        WHERE subject.prerequisite_subject_id = selection.source_subject_id AND subject.deleted_at IS NULL
        ORDER BY subject.id
      ) AS subjects
    ) available
    WHERE CASE
      -- An exact retry is a no-op. A partial overlap or a different set is stale.
      WHEN applied.subjects IS NOT NULL THEN applied.subjects <> selection.subjects
      ELSE source.student_id IS NULL OR NOT (selection.subjects <@ available.subjects)
        OR EXISTS (
          SELECT 1 FROM requested choice
          WHERE choice.student_id = selection.student_id AND choice.source_subject_id = selection.source_subject_id
            AND choice.reviewed_subject_ids IS DISTINCT FROM available.subjects
        )
    END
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
    ON CONFLICT (source_year, student_id, source_subject_id, next_subject_id) DO NOTHING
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

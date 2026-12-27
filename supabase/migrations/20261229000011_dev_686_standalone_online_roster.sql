-- Tutor roster management applies only before a standalone online session starts.
CREATE FUNCTION public.ucat_live_standalone_roster_actor(
  p_actor_user_id uuid,
  p_session_id uuid
)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT tutor.id
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id
    AND session.class_id IS NULL
    AND session.schedule_origin = 'CUSTOM'
    AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL
    AND session.end_at > now()
    AND subject.name = 'UCAT'
    AND delivery.online
    AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
    AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence
    AND NOT EXISTS (
      SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = session.id
    );
$$;

CREATE FUNCTION public.ucat_live_roster_student_eligible(p_student_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students student
    WHERE student.id = p_student_id
      AND student.user_id IS NOT NULL
      AND student.deleted_at IS NULL
      AND (
        student.ucat_signup_completed_at IS NOT NULL
        OR EXISTS (
          SELECT 1
          FROM public.classes_students enrolment
          JOIN public.classes class ON class.id = enrolment.class_id
          JOIN public.subjects subject ON subject.id = class.subject_id
          WHERE enrolment.student_id = student.id
            AND enrolment.unenrolled_at IS NULL
            AND subject.name = 'UCAT'
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.ucat_live_standalone_roster_actor(uuid, uuid),
  public.ucat_live_roster_student_eligible(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_standalone_roster(
  p_actor_user_id uuid,
  p_session_id uuid,
  p_search text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  search_text text := lower(trim(coalesce(p_search, '')));
  candidates jsonb := '[]'::jsonb;
BEGIN
  IF public.ucat_live_standalone_roster_actor(p_actor_user_id, p_session_id) IS NULL THEN
    RETURN jsonb_build_object('editable', false, 'candidates', candidates);
  END IF;

  IF length(search_text) BETWEEN 2 AND 100 THEN
    SELECT coalesce(jsonb_agg(to_jsonb(candidate) ORDER BY candidate.name, candidate.id), '[]'::jsonb)
    INTO candidates
    FROM (
      SELECT student.id, concat_ws(' ', student.first_name, student.last_name) AS name
      FROM public.students student
      WHERE strpos(lower(concat_ws(' ', student.first_name, student.last_name)), search_text) > 0
        AND public.ucat_live_roster_student_eligible(student.id)
      ORDER BY student.first_name, student.last_name, student.id
      LIMIT 30
    ) candidate;
  END IF;

  RETURN jsonb_build_object('editable', true, 'candidates', candidates);
END;
$$;

CREATE FUNCTION public.ucat_live_replace_standalone_roster(
  p_actor_user_id uuid,
  p_session_id uuid,
  p_expected_student_ids uuid[],
  p_student_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_staff_id uuid;
  current_student_ids uuid[];
  expected_student_ids uuid[];
  desired_student_ids uuid[];
BEGIN
  -- Coordinate with the session start command before checking the roster and phase.
  PERFORM 1 FROM public.sessions WHERE id = p_session_id FOR UPDATE;
  actor_staff_id := public.ucat_live_standalone_roster_actor(p_actor_user_id, p_session_id);
  IF actor_staff_id IS NULL THEN
    RAISE EXCEPTION 'Roster is read-only for this session' USING ERRCODE = '42501';
  END IF;
  IF p_expected_student_ids IS NULL OR p_student_ids IS NULL
    OR array_position(p_expected_student_ids, NULL) IS NOT NULL
    OR array_position(p_student_ids, NULL) IS NOT NULL
    OR cardinality(p_student_ids) > 500
  THEN
    RAISE EXCEPTION 'Invalid student roster' USING ERRCODE = '22023';
  END IF;

  SELECT ARRAY(
    SELECT student_id FROM public.sessions_students WHERE session_id = p_session_id ORDER BY student_id
  ) INTO current_student_ids;
  SELECT ARRAY(SELECT DISTINCT id FROM unnest(p_expected_student_ids) AS ids(id) ORDER BY id)
  INTO expected_student_ids;
  SELECT ARRAY(SELECT DISTINCT id FROM unnest(p_student_ids) AS ids(id) ORDER BY id)
  INTO desired_student_ids;

  IF current_student_ids = desired_student_ids THEN RETURN; END IF;
  IF current_student_ids <> expected_student_ids THEN
    RAISE EXCEPTION 'Roster has changed' USING ERRCODE = 'PT409';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(desired_student_ids) AS desired(id)
    WHERE NOT (desired.id = ANY(current_student_ids))
      AND NOT public.ucat_live_roster_student_eligible(desired.id)
  ) THEN
    RAISE EXCEPTION 'A selected student is no longer eligible' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.sessions_students
  WHERE session_id = p_session_id AND NOT (student_id = ANY(desired_student_ids));

  INSERT INTO public.sessions_students (session_id, student_id, created_by)
  SELECT p_session_id, desired.id, actor_staff_id
  FROM unnest(desired_student_ids) AS desired(id)
  WHERE NOT (desired.id = ANY(current_student_ids))
  ON CONFLICT (session_id, student_id) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_standalone_roster(uuid, uuid, text),
  public.ucat_live_replace_standalone_roster(uuid, uuid, uuid[], uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_standalone_roster(uuid, uuid, text),
  public.ucat_live_replace_standalone_roster(uuid, uuid, uuid[], uuid[])
  TO service_role;

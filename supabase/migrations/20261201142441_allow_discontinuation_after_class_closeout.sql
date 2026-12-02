CREATE OR REPLACE FUNCTION public.discontinue_student(
  p_student_id UUID,
  p_discontinued_by UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student_status TEXT;
  v_now timestamptz := now();
  v_future_sessions JSONB;
  v_jwt_role TEXT := coalesce((SELECT auth.jwt() ->> 'role'), '');
  v_request_role TEXT := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), '');
  -- service_role API calls, or internal SQL/triggers/cron (no PostgREST JWT role claim)
  v_is_elevated BOOLEAN :=
    v_jwt_role = 'service_role'
    OR v_request_role = 'service_role'
    OR (
      nullif(current_setting('request.jwt.claim.role', true), '') IS NULL
      AND nullif(current_setting('request.jwt.claims', true), '') IS NULL
    );
BEGIN
  IF NOT (
    v_is_elevated
    OR (SELECT public.is_adminstaff_active())
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Admins must discontinue as themselves (elevated callers may set requested_by).
  IF NOT v_is_elevated
     AND p_discontinued_by IS DISTINCT FROM (SELECT public.current_staff_id()) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT status INTO v_student_status
  FROM students
  WHERE id = p_student_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Student not found'
    );
  END IF;

  IF v_student_status = 'DISCONTINUED' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Student is already discontinued'
    );
  END IF;

  IF v_student_status IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Student has no in-person relationship');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.classes_students enrolment
    JOIN public.classes class ON class.id = enrolment.class_id
    WHERE enrolment.student_id = p_student_id
      AND (enrolment.unenrolled_at IS NULL OR enrolment.unenrolled_at > v_now)
      AND (
        enrolment.enrolled_at >= v_now
        OR class.session_end_date >= (v_now AT TIME ZONE class.schedule_timezone)::date
        OR EXISTS (
          SELECT 1 FROM public.sessions session
          WHERE session.class_id = class.id
            AND session.deleted_at IS NULL AND session.calendar_tombstone_until IS NULL
            AND session.status = 'ACTIVE'
            AND (session.start_at >= v_now OR session.end_at > v_now)
        )
      )
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Unenroll student from ongoing classes first'
    );
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'id', session.id, 'type', session.type, 'start_at', session.start_at,
    'subject_id', session.subject_id
  ) ORDER BY session.start_at)
  INTO v_future_sessions
  FROM public.sessions_students assignment
  JOIN public.sessions session ON session.id = assignment.session_id
  WHERE assignment.student_id = p_student_id
    AND session.deleted_at IS NULL AND session.calendar_tombstone_until IS NULL
    AND session.status = 'ACTIVE'
    AND (session.start_at >= v_now OR session.end_at > v_now);

  IF v_future_sessions IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', false, 'error', 'Student has future sessions', 'sessions', v_future_sessions
    );
  END IF;

  -- Use the regular enrolment update triggers. Ending at the time of the action
  -- keeps past assignments, attendance and billing outside the excluded interval.
  UPDATE public.classes_students
  SET unenrolled_at = v_now, unenrolled_by = p_discontinued_by
  WHERE student_id = p_student_id AND (unenrolled_at IS NULL OR unenrolled_at > v_now);

  UPDATE students
  SET status = 'DISCONTINUED',
      discontinued_by = p_discontinued_by,
      updated_at = NOW()
  WHERE id = p_student_id;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Student discontinued successfully'
  );
END;
$$;

COMMENT ON FUNCTION public.discontinue_student IS
  'Discontinue an in-person relationship after closing finished class enrolments and checking for outstanding sessions.';

CREATE OR REPLACE FUNCTION public.enroll_student_in_class(
  p_class_id UUID,
  p_student_id UUID,
  p_enrolled_at TIMESTAMPTZ,
  p_enrolled_by UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_enrollment_id UUID;
  v_student_status TEXT;
BEGIN
  IF coalesce((SELECT auth.role()), '') <> 'service_role'
     AND NOT coalesce((SELECT public.is_adminstaff_active()), false) THEN
    RAISE EXCEPTION 'Only active admin staff may change class enrolments'
      USING ERRCODE = '42501';
  END IF;

  -- Discontinuation locks the same student row before checking commitments.
  SELECT status INTO v_student_status
  FROM public.students
  WHERE id = p_student_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found';
  END IF;

  IF v_student_status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'Student must be active to enrol in a class';
  END IF;

  INSERT INTO public.classes_students (
    id,
    class_id,
    student_id,
    enrolled_at,
    enrolled_by
  ) VALUES (
    gen_random_uuid(),
    p_class_id,
    p_student_id,
    p_enrolled_at,
    p_enrolled_by
  )
  RETURNING id INTO v_enrollment_id;

  RETURN v_enrollment_id;
END;
$$;

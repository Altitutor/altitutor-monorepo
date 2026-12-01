-- Trials and subsidy interviews share the capacity of staffed admin shifts.
-- Keep these helpers private: the existing caller-facing RPCs retain their grants
-- and authorization wrappers. Drafting continues through its existing rules.
CREATE FUNCTION private.admin_shift_booking_staff(p_start_at timestamptz, p_end_at timestamptz)
RETURNS TABLE(staff_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT s.id FROM public.staff s
  WHERE s.status = 'ACTIVE' AND EXISTS (
    SELECT 1 FROM public.sessions shift
    JOIN public.sessions_staff assignment ON assignment.session_id = shift.id
    WHERE shift.type = 'ADMIN_SHIFT' AND shift.status = 'ACTIVE'
      AND shift.calendar_tombstone_until IS NULL
      AND NOT assignment.planned_absence AND assignment.staff_id = s.id
      AND shift.start_at <= p_start_at AND shift.end_at >= p_end_at
  );
$$;

CREATE FUNCTION private.available_admin_shift_booking_staff(
  p_start_at timestamptz, p_end_at timestamptz,
  p_exclude_session_id uuid DEFAULT NULL, p_exclude_reservation_id uuid DEFAULT NULL
)
RETURNS TABLE(staff_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT candidate.staff_id
  FROM private.admin_shift_booking_staff(p_start_at, p_end_at) candidate
  CROSS JOIN LATERAL (
    SELECT make_interval(mins => COALESCE((SELECT setting_value::integer
      FROM public.booking_settings WHERE setting_key = 'booking_buffer_minutes'), 0)) AS gap
  ) settings
  WHERE NOT EXISTS (
    SELECT 1 FROM public.sessions busy
    JOIN public.sessions_staff assignment ON assignment.session_id = busy.id
    WHERE assignment.staff_id = candidate.staff_id AND NOT assignment.planned_absence
      AND busy.id IS DISTINCT FROM p_exclude_session_id
      AND busy.status = 'ACTIVE' AND busy.type <> 'ADMIN_SHIFT'
      AND busy.calendar_tombstone_until IS NULL
      AND busy.start_at < p_end_at + settings.gap
      AND busy.end_at > p_start_at - settings.gap
  ) AND NOT EXISTS (
    SELECT 1 FROM public.slot_reservations reservation
    WHERE reservation.staff_id = candidate.staff_id AND reservation.expires_at > now()
      AND reservation.id IS DISTINCT FROM p_exclude_reservation_id
      AND tstzrange(reservation.start_at, reservation.end_at, '[)') && tstzrange(p_start_at, p_end_at, '[)')
  );
$$;

CREATE FUNCTION private.claim_admin_shift_booking_staff(
  p_start_at timestamptz, p_end_at timestamptz, p_preferred_staff_id uuid,
  p_exclude_session_id uuid, p_exclude_reservation_id uuid
)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  assigned_staff_id uuid;
  min_advance_days integer;
BEGIN
  IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at <= p_start_at THEN
    RAISE EXCEPTION 'Invalid booking interval';
  END IF;
  -- Trial/subsidy notice applies even to legacy admin date-bypass callers.
  SELECT COALESCE((SELECT setting_value::integer FROM public.booking_settings
    WHERE setting_key = 'min_advance_booking_days'), 1) INTO min_advance_days;
  IF p_start_at < now() OR (p_start_at AT TIME ZONE 'Australia/Adelaide')::date
    < (now() AT TIME ZONE 'Australia/Adelaide')::date + min_advance_days
  THEN
    RAISE EXCEPTION 'No staff available for this slot';
  END IF;

  -- Lock all supporting staff, not just those that appeared free to an earlier
  -- calendar read. A fresh statement after a wait sees committed assignments.
  -- Stable ordering also handles partially overlapping multi-staff shifts.
  PERFORM s.id FROM public.staff s
  WHERE s.id IN (SELECT candidate.staff_id
    FROM private.admin_shift_booking_staff(p_start_at, p_end_at) candidate)
  ORDER BY s.id FOR UPDATE;

  SELECT available.staff_id INTO assigned_staff_id
  FROM private.available_admin_shift_booking_staff(
    p_start_at, p_end_at, p_exclude_session_id, p_exclude_reservation_id
  ) available
  WHERE p_preferred_staff_id IS NULL OR available.staff_id = p_preferred_staff_id
  ORDER BY available.staff_id LIMIT 1;
  IF assigned_staff_id IS NULL THEN
    RAISE EXCEPTION 'No staff available for this slot';
  END IF;
  RETURN assigned_staff_id;
END;
$$;

CREATE FUNCTION private.admin_shift_booking_slots(
  p_start_date date, p_end_date date, p_duration_minutes integer
)
RETURNS TABLE(start_at timestamptz, end_at timestamptz, available_staff_ids uuid[], is_available boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  min_advance_days integer;
BEGIN
  IF p_duration_minutes IS NULL OR p_duration_minutes <= 0 THEN
    RAISE EXCEPTION 'Invalid session duration';
  END IF;
  SELECT COALESCE((SELECT setting_value::integer FROM public.booking_settings
    WHERE setting_key = 'min_advance_booking_days'), 1) INTO min_advance_days;

  RETURN QUERY
  WITH times AS (
    SELECT DISTINCT generated.value AS starts_at,
      generated.value + make_interval(mins => p_duration_minutes) AS ends_at
    FROM public.sessions shift
    CROSS JOIN LATERAL generate_series(shift.start_at,
      shift.end_at - make_interval(mins => p_duration_minutes),
      make_interval(mins => p_duration_minutes)) generated(value)
    WHERE shift.type = 'ADMIN_SHIFT' AND shift.status = 'ACTIVE'
      AND shift.calendar_tombstone_until IS NULL
      AND shift.start_at < ((p_end_date + 1)::timestamp AT TIME ZONE 'Australia/Adelaide')
      AND shift.end_at > (p_start_date::timestamp AT TIME ZONE 'Australia/Adelaide')
      AND (generated.value AT TIME ZONE 'Australia/Adelaide')::date BETWEEN p_start_date AND p_end_date
      AND generated.value >= now() AND (generated.value AT TIME ZONE 'Australia/Adelaide')::date
        >= (now() AT TIME ZONE 'Australia/Adelaide')::date + min_advance_days
  )
  SELECT times.starts_at, times.ends_at, available.ids, true
  FROM times
  CROSS JOIN LATERAL (
    SELECT array_agg(member.staff_id ORDER BY member.staff_id) AS ids
    FROM private.available_admin_shift_booking_staff(times.starts_at, times.ends_at) member
  ) available
  WHERE cardinality(available.ids) > 0
  ORDER BY times.starts_at, times.ends_at;
END;
$$;

REVOKE ALL ON FUNCTION private.admin_shift_booking_staff(timestamptz,timestamptz),
  private.available_admin_shift_booking_staff(timestamptz,timestamptz,uuid,uuid),
  private.claim_admin_shift_booking_staff(timestamptz,timestamptz,uuid,uuid,uuid),
  private.admin_shift_booking_slots(date,date,integer)
FROM PUBLIC, anon, authenticated, service_role;

-- Extend the existing internal implementation so the public availability
-- wrapper keeps enforcing who may bypass date restrictions.
DO $migration$
DECLARE
  definition text;
  updated_definition text;
BEGIN
  SELECT pg_get_functiondef('public.get_available_slots_internal(date,date,public.session_type,uuid,integer,boolean)'::regprocedure)
    INTO definition;
  updated_definition := replace(definition,
    '  DELETE FROM slot_reservations WHERE expires_at <= NOW();',
    $patch$  DELETE FROM slot_reservations WHERE expires_at <= NOW();
  IF p_session_type IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW') THEN
    RETURN QUERY SELECT * FROM private.admin_shift_booking_slots(
      p_start_date, p_end_date, p_duration_minutes
    );
    RETURN;
  END IF;$patch$);
  IF definition = updated_definition THEN RAISE EXCEPTION 'Expected availability cleanup seam'; END IF;
  updated_definition := regexp_replace(updated_definition,
    '^.*s\.(trial_session_availability|subsidy_interview_availability).*$','', 'gn');
  IF position('s.trial_session_availability' IN updated_definition) > 0
    OR position('s.subsidy_interview_availability' IN updated_definition) > 0
  THEN RAISE EXCEPTION 'Obsolete availability columns remain'; END IF;
  EXECUTE updated_definition;
END;
$migration$;

-- Explicit selections and reservations must satisfy the same rules as the
-- calendar. Preserve the existing drafting implementation and RPC signatures.
DO $migration$
DECLARE
  definition text;
  updated_definition text;
BEGIN
  SELECT pg_get_functiondef('public.create_booking_session(public.session_type,uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,boolean)'::regprocedure)
    INTO definition;
  updated_definition := replace(definition,
    '  -- Get available staff for slot if not assigned
  IF v_assigned_staff_id IS NULL THEN',
    $patch$  IF p_session_type IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW') THEN
    v_assigned_staff_id := private.claim_admin_shift_booking_staff(
      p_start_at, p_end_at, v_assigned_staff_id, NULL, p_reservation_id
    );
  ELSIF v_assigned_staff_id IS NULL THEN$patch$);
  IF definition = updated_definition THEN RAISE EXCEPTION 'Expected booking assignment seam'; END IF;
  EXECUTE updated_definition;

  SELECT pg_get_functiondef('public.reschedule_session(uuid,uuid,public.session_type,timestamptz,timestamptz,uuid,uuid,uuid,uuid,boolean)'::regprocedure)
    INTO definition;
  updated_definition := replace(definition,
    '  -- Get available staff for slot if not assigned
  IF v_assigned_staff_id IS NULL THEN',
    $patch$  IF p_session_type IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW') THEN
    v_assigned_staff_id := private.claim_admin_shift_booking_staff(
      p_start_at, p_end_at, v_assigned_staff_id, p_original_session_id, p_reservation_id
    );
  ELSIF v_assigned_staff_id IS NULL THEN$patch$);
  IF definition = updated_definition THEN RAISE EXCEPTION 'Expected reschedule assignment seam'; END IF;
  definition := updated_definition;
  updated_definition := replace(definition,
    'v_student_status = ''TRIAL'' AND p_session_type != ''TRIAL_SESSION''',
    'v_student_status = ''TRIAL'' AND p_session_type NOT IN (''TRIAL_SESSION'', ''SUBSIDY_INTERVIEW'')');
  IF definition = updated_definition THEN RAISE EXCEPTION 'Expected trial reschedule eligibility seam'; END IF;
  definition := updated_definition;
  updated_definition := replace(definition,
    '    AND ss.planned_absence = false;',
    '    AND ss.planned_absence = false FOR UPDATE OF s;');
  IF definition = updated_definition THEN RAISE EXCEPTION 'Expected original session lookup seam'; END IF;
  EXECUTE updated_definition;
END;
$migration$;

-- The admin new-student booking path used to permit an unassigned session or
-- bypass all availability with a staff ID. Route it through the common booking
-- transaction while preserving parent participation and actor attribution.
DO $migration$
DECLARE
  definition text;
  assignment_start integer;
  result_start integer;
BEGIN
  SELECT pg_get_functiondef('public.create_admin_trial_booking(text,text,text,timestamptz,timestamptz,uuid,text,text,integer,uuid[],boolean,text,text,text,text,uuid)'::regprocedure)
    INTO definition;
  assignment_start := strpos(definition, '  IF p_staff_id IS NOT NULL THEN');
  result_start := strpos(definition, '  v_result := jsonb_build_object(');
  IF assignment_start = 0 OR result_start <= assignment_start THEN
    RAISE EXCEPTION 'Expected admin booking assignment seam';
  END IF;
  definition := substr(definition, 1, assignment_start - 1) || $patch$
  v_session_id := public.create_booking_session(
    p_session_type := 'TRIAL_SESSION', p_student_id := v_student_id,
    p_start_at := p_start_at, p_end_at := p_end_at, p_staff_id := p_staff_id,
    p_created_by := p_created_by, p_bypass_date_restrictions := true
  );
  SELECT staff_id INTO v_assigned_staff_id FROM public.sessions_staff
  WHERE session_id = v_session_id AND NOT planned_absence LIMIT 1;
  IF v_parent_id IS NOT NULL THEN
    INSERT INTO public.sessions_parents(session_id, parent_id, created_by)
    VALUES (v_session_id, v_parent_id, v_created_by_staff_id)
    ON CONFLICT (session_id, parent_id) DO NOTHING;
  END IF;
  $patch$ || substr(definition, result_start);
  EXECUTE definition;
END;
$migration$;


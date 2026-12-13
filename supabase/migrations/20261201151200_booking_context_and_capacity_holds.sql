-- Preserve the existing public calendar contract while adding caller-checked
-- reschedule/reservation context. Slot starts retain their duration-sized grid.
CREATE FUNCTION private.assert_booking_context(
  p_session_type public.session_type, p_original_session_id uuid, p_reservation_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  IF p_original_session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.sessions s JOIN public.sessions_students attendance ON attendance.session_id=s.id
    WHERE s.id=p_original_session_id AND s.type=p_session_type AND s.status='ACTIVE'
      AND s.calendar_tombstone_until IS NULL AND NOT attendance.planned_absence
      AND ((SELECT auth.role())='service_role' OR public.is_adminstaff_active()
        OR attendance.student_id=public.current_student_id())
  ) THEN RAISE EXCEPTION 'Original session not found or forbidden'; END IF;
  IF p_reservation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.slot_reservations r WHERE r.id=p_reservation_id
      AND r.session_type=p_session_type AND r.expires_at>now()
      AND ((SELECT auth.role())='service_role' OR r.reserved_by=(SELECT auth.uid()))
  ) THEN RAISE EXCEPTION 'Reservation expired, not found or forbidden'; END IF;
END;
$$;

CREATE FUNCTION private.admin_shift_booking_slots(
  p_start_date date, p_end_date date, p_duration_minutes integer,
  p_original_session_id uuid, p_reservation_id uuid
) RETURNS TABLE(start_at timestamptz,end_at timestamptz,available_staff_ids uuid[],is_available boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  WITH times AS (
    SELECT DISTINCT value AS starts_at, value+make_interval(mins=>p_duration_minutes) AS ends_at
    FROM public.sessions shift CROSS JOIN LATERAL generate_series(shift.start_at,
      shift.end_at-make_interval(mins=>p_duration_minutes),make_interval(mins=>p_duration_minutes)) value
    WHERE shift.type='ADMIN_SHIFT' AND shift.status='ACTIVE' AND shift.calendar_tombstone_until IS NULL
      AND shift.start_at<((p_end_date+1)::timestamp AT TIME ZONE 'Australia/Adelaide')
      AND shift.end_at>(p_start_date::timestamp AT TIME ZONE 'Australia/Adelaide')
      AND (value AT TIME ZONE 'Australia/Adelaide')::date BETWEEN p_start_date AND p_end_date
      AND value>=now() AND (value AT TIME ZONE 'Australia/Adelaide')::date >=
        (now() AT TIME ZONE 'Australia/Adelaide')::date + COALESCE((SELECT setting_value::integer
          FROM public.booking_settings WHERE setting_key='min_advance_booking_days'),1)
  )
  SELECT times.starts_at,times.ends_at,available.ids,true FROM times
  CROSS JOIN LATERAL (SELECT array_agg(member.staff_id ORDER BY member.staff_id) ids
    FROM private.available_admin_shift_booking_staff(times.starts_at,times.ends_at,
      p_original_session_id,p_reservation_id) member) available
  WHERE cardinality(available.ids)>0 ORDER BY times.starts_at;
$$;

-- Reuse the installed drafting rules rather than creating a second eligibility
-- implementation. Only add exclusions and an exact-interval mode for warnings
-- and holds; normal calendars still use the existing grid.
DO $migration$
DECLARE definition text; updated_definition text; seam integer;
BEGIN
  SELECT pg_get_functiondef('public.get_available_slots_internal(date,date,public.session_type,uuid,integer,boolean)'::regprocedure) INTO definition;
  seam:=strpos(definition,'RETURNS TABLE');
  IF seam=0 THEN RAISE EXCEPTION 'Expected availability return contract'; END IF;
  definition:='CREATE FUNCTION private.booking_slots(p_start_date date,p_end_date date,p_session_type public.session_type,p_subject_id uuid,p_duration_minutes integer,p_bypass_date_restrictions boolean,p_original_session_id uuid,p_reservation_id uuid,p_exact_start_at timestamptz) '
    ||substr(definition,seam);
  definition:=replace(definition,'SECURITY DEFINER','SECURITY INVOKER');
  updated_definition:=replace(definition,
    '  IF p_session_type IN (''TRIAL_SESSION'', ''SUBSIDY_INTERVIEW'') THEN',
    $patch$  IF p_duration_minutes IS NULL OR p_duration_minutes<=0 THEN RAISE EXCEPTION 'Invalid session duration'; END IF;
  IF p_exact_start_at IS NOT NULL AND p_session_type IN ('TRIAL_SESSION','SUBSIDY_INTERVIEW') THEN
    IF p_bypass_date_restrictions OR (p_exact_start_at>=now() AND
      (p_exact_start_at AT TIME ZONE 'Australia/Adelaide')::date >=
      (now() AT TIME ZONE 'Australia/Adelaide')::date + COALESCE((SELECT setting_value::integer
        FROM booking_settings WHERE setting_key='min_advance_booking_days'),1)) THEN
      RETURN QUERY SELECT p_exact_start_at,p_exact_start_at+make_interval(mins=>p_duration_minutes),
        array_agg(member.staff_id ORDER BY member.staff_id),true
      FROM private.available_admin_shift_booking_staff(p_exact_start_at,
        p_exact_start_at+make_interval(mins=>p_duration_minutes),p_original_session_id,p_reservation_id) member
      HAVING count(*)>0;
    END IF;
    RETURN;
  END IF;
  IF p_session_type IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW') THEN$patch$);
  IF definition=updated_definition THEN RAISE EXCEPTION 'Expected trial calendar dispatch'; END IF;
  definition:=updated_definition;
  definition:=replace(definition,'p_start_date, p_end_date, p_duration_minutes',
    'p_start_date, p_end_date, p_duration_minutes, p_original_session_id, p_reservation_id');
  updated_definition:=replace(definition,'v_slot_start_time := v_opening_start;',
    $patch$IF p_exact_start_at IS NULL THEN v_slot_start_time := v_opening_start;
      ELSE
        v_slot_start_time := (p_exact_start_at AT TIME ZONE 'Australia/Adelaide')::time;
        IF v_slot_start_time<v_opening_start THEN CONTINUE; END IF;
      END IF;$patch$);
  IF definition=updated_definition THEN RAISE EXCEPTION 'Expected drafting grid seam'; END IF;
  definition:=updated_definition;
  definition:=replace(definition,
    'v_slot_start_time := v_slot_start_time + (p_duration_minutes || '' minutes'')::INTERVAL;',
    'v_slot_start_time := CASE WHEN p_exact_start_at IS NOT NULL THEN v_opening_end ELSE v_slot_start_time + (p_duration_minutes || '' minutes'')::INTERVAL END;');
  definition:=replace(definition,'AND sess.status = ''ACTIVE''',
    'AND sess.id IS DISTINCT FROM p_original_session_id AND NOT ss.planned_absence AND sess.status = ''ACTIVE''');
  updated_definition:=replace(definition,'AND sr.expires_at > NOW()',
    'AND sr.id IS DISTINCT FROM p_reservation_id AND sr.expires_at > NOW()');
  IF definition=updated_definition THEN RAISE EXCEPTION 'Expected reservation conflict seam'; END IF;
  EXECUTE updated_definition;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.get_available_slots_internal(
  p_start_date date,p_end_date date,p_session_type public.session_type,p_subject_id uuid DEFAULT NULL,
  p_duration_minutes integer DEFAULT 60,p_bypass_date_restrictions boolean DEFAULT NULL
) RETURNS TABLE(start_at timestamptz,end_at timestamptz,available_staff_ids uuid[],is_available boolean)
LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  SELECT * FROM private.booking_slots(p_start_date,p_end_date,p_session_type,p_subject_id,p_duration_minutes,
    COALESCE(p_bypass_date_restrictions,public.is_adminstaff_active()),NULL,NULL,NULL);
$$;
REVOKE ALL ON FUNCTION public.get_available_slots_internal(date,date,public.session_type,uuid,integer,boolean)
FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.get_booking_available_slots(
  p_start_date date,p_end_date date,p_session_type public.session_type,p_subject_id uuid DEFAULT NULL,
  p_duration_minutes integer DEFAULT 60,p_bypass_date_restrictions boolean DEFAULT NULL,
  p_original_session_id uuid DEFAULT NULL,p_reservation_id uuid DEFAULT NULL
) RETURNS TABLE(start_at timestamptz,end_at timestamptz,available_staff_ids uuid[],is_available boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE bypass boolean:=public.is_adminstaff_active() AND COALESCE(p_bypass_date_restrictions,true);
BEGIN
  IF p_bypass_date_restrictions IS TRUE AND NOT public.is_adminstaff_active() THEN RAISE EXCEPTION 'forbidden'; END IF;
  PERFORM private.assert_booking_context(p_session_type,p_original_session_id,p_reservation_id);
  RETURN QUERY SELECT * FROM private.booking_slots(p_start_date,p_end_date,p_session_type,p_subject_id,
    p_duration_minutes,bypass,p_original_session_id,p_reservation_id,NULL);
END;
$$;

CREATE FUNCTION public.get_booking_available_staff(
  p_start_at timestamptz,p_end_at timestamptz,p_session_type public.session_type,
  p_subject_id uuid DEFAULT NULL,p_original_session_id uuid DEFAULT NULL,p_reservation_id uuid DEFAULT NULL
) RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE staff_ids uuid[];
BEGIN
  IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at THEN RAISE EXCEPTION 'Invalid booking interval'; END IF;
  PERFORM private.assert_booking_context(p_session_type,p_original_session_id,p_reservation_id);
  SELECT slot.available_staff_ids INTO staff_ids FROM private.booking_slots(
    (p_start_at AT TIME ZONE 'Australia/Adelaide')::date,(p_start_at AT TIME ZONE 'Australia/Adelaide')::date,
    p_session_type,p_subject_id,ceil(extract(epoch FROM (p_end_at-p_start_at))/60)::integer,
    public.is_adminstaff_active(),p_original_session_id,p_reservation_id,p_start_at) slot LIMIT 1;
  RETURN COALESCE(staff_ids,'{}'::uuid[]);
END;
$$;

REVOKE ALL ON FUNCTION private.assert_booking_context(public.session_type,uuid,uuid),
  private.admin_shift_booking_slots(date,date,integer,uuid,uuid),
  private.booking_slots(date,date,public.session_type,uuid,integer,boolean,uuid,uuid,timestamptz)
FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.get_booking_available_slots(date,date,public.session_type,uuid,integer,boolean,uuid,uuid),
  public.get_booking_available_staff(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_booking_available_slots(date,date,public.session_type,uuid,integer,boolean,uuid,uuid),
  public.get_booking_available_staff(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid)
TO authenticated,service_role;

-- Self-service bookings and holds share one atomic staff claim. An actual
-- authenticated admin may deliberately override availability and date notice;
-- a caller-supplied flag or created_by ID alone cannot grant that override.
DO $migration$
DECLARE signature regprocedure; definition text; updated_definition text; is_reschedule boolean;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.create_booking_session(public.session_type,uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,boolean)'::regprocedure,
    'public.reschedule_session(uuid,uuid,public.session_type,timestamptz,timestamptz,uuid,uuid,uuid,uuid,boolean)'::regprocedure
  ] LOOP
    is_reschedule:=signature::text LIKE '%reschedule_session%';
    SELECT pg_get_functiondef(signature) INTO definition;
    updated_definition:=replace(definition,'  -- Convert user_id (p_created_by) to staff.id for created_by fields',
      $patch$  v_bypass_restrictions := v_bypass_restrictions AND public.is_adminstaff_active();
  IF (SELECT auth.role())='authenticated' AND NOT public.is_adminstaff_active()
    AND p_student_id IS DISTINCT FROM public.current_student_id() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at THEN RAISE EXCEPTION 'Invalid booking interval'; END IF;
  -- Convert user_id (p_created_by) to staff.id for created_by fields$patch$);
    IF definition=updated_definition THEN RAISE EXCEPTION 'Expected booking actor seam'; END IF;
    definition:=updated_definition;
    updated_definition:=replace(definition,
      '  IF p_session_type IN (''TRIAL_SESSION'', ''SUBSIDY_INTERVIEW'') THEN',
      '  IF NOT v_bypass_restrictions THEN');
    IF definition=updated_definition THEN RAISE EXCEPTION 'Expected strict claim seam'; END IF;
    definition:=replace(updated_definition,'private.claim_admin_shift_booking_staff(', 'private.claim_booking_staff(p_session_type,');
    definition:=replace(definition,'p_start_at, p_end_at, v_assigned_staff_id,',
      'p_start_at, p_end_at, p_subject_id, v_assigned_staff_id,');
    updated_definition:=replace(definition,'      AND expires_at > NOW();','      AND expires_at > NOW() FOR UPDATE;');
    IF definition=updated_definition THEN RAISE EXCEPTION 'Expected reservation lock seam'; END IF;
    definition:=updated_definition;
    updated_definition:=replace(definition,'    -- Validate slot matches reservation',
      $patch$    IF (SELECT auth.role())='authenticated' AND v_reservation_record.reserved_by IS DISTINCT FROM (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'Reservation does not belong to caller';
    END IF;
    IF v_reservation_record.session_type IS DISTINCT FROM p_session_type
      OR v_reservation_record.subject_id IS DISTINCT FROM p_subject_id THEN
      RAISE EXCEPTION 'Booking type or subject does not match reservation';
    END IF;
    -- Validate slot matches reservation$patch$);
    IF definition=updated_definition THEN RAISE EXCEPTION 'Expected reservation contract seam'; END IF;
    definition:=updated_definition;
    IF is_reschedule THEN
      updated_definition:=replace(definition,'  -- Use p_staff_id if provided (highest priority)',
        $patch$  IF NOT v_bypass_restrictions THEN
    PERFORM private.assert_booking_context(p_session_type,p_original_session_id,NULL);
    IF (SELECT (start_at AT TIME ZONE 'Australia/Adelaide')::date FROM sessions WHERE id=p_original_session_id)
      < (now() AT TIME ZONE 'Australia/Adelaide')::date + COALESCE((SELECT setting_value::integer
        FROM booking_settings WHERE setting_key='min_advance_booking_days'),1) THEN
      RAISE EXCEPTION 'Sessions cannot be changed within minimum booking notice';
    END IF;
  END IF;
  -- Use p_staff_id if provided (highest priority)$patch$);
      IF definition=updated_definition THEN RAISE EXCEPTION 'Expected reschedule notice seam'; END IF;
      definition:=updated_definition;
    END IF;
    EXECUTE definition;
  END LOOP;
END;
$migration$;

-- Drafting still uses its existing schedule rules, evaluated in Adelaide rather
-- than the database session timezone. Absolute past-time comparisons use now().
DO $migration$
DECLARE definition text; updated_definition text;
BEGIN
  SELECT pg_get_functiondef('private.booking_slots(date,date,public.session_type,uuid,integer,boolean,uuid,uuid,timestamptz)'::regprocedure) INTO definition;
  updated_definition:=replace(definition,'v_now_adelaide TIMESTAMPTZ;','v_now_adelaide TIMESTAMP;');
  IF definition=updated_definition THEN RAISE EXCEPTION 'Expected drafting Adelaide clock seam'; END IF;
  updated_definition:=replace(updated_definition,'v_slot_start < v_now_adelaide','v_slot_start < NOW()');
  updated_definition:=replace(updated_definition,'v_slot_start::DATE < v_min_booking_date',
    '(v_slot_start AT TIME ZONE ''Australia/Adelaide'')::DATE < v_min_booking_date');
  EXECUTE updated_definition;
END;
$migration$;

-- Holds use the same gap as booked sessions, including across session types.
DO $migration$
DECLARE definition text; updated_definition text;
BEGIN
  SELECT pg_get_functiondef('private.available_admin_shift_booking_staff(timestamptz,timestamptz,uuid,uuid)'::regprocedure) INTO definition;
  updated_definition:=replace(definition,
    'AND tstzrange(reservation.start_at, reservation.end_at, ''[)'') && tstzrange(p_start_at, p_end_at, ''[)'')',
    'AND reservation.start_at < p_end_at + settings.gap AND reservation.end_at > p_start_at - settings.gap');
  IF definition=updated_definition THEN RAISE EXCEPTION 'Expected shift hold conflict seam'; END IF;
  EXECUTE updated_definition;
  SELECT pg_get_functiondef('private.booking_slots(date,date,public.session_type,uuid,integer,boolean,uuid,uuid,timestamptz)'::regprocedure) INTO definition;
  updated_definition:=replace(definition,
    'AND tstzrange(sr.start_at, sr.end_at) && tstzrange(v_slot_start, v_slot_end)',
    'AND sr.start_at < v_slot_end + make_interval(mins=>v_booking_buffer) AND sr.end_at > v_slot_start - make_interval(mins=>v_booking_buffer)');
  IF definition=updated_definition THEN RAISE EXCEPTION 'Expected drafting hold conflict seam'; END IF;
  EXECUTE updated_definition;
END;
$migration$;

CREATE FUNCTION private.claim_booking_staff(
  p_session_type public.session_type,p_start_at timestamptz,p_end_at timestamptz,p_subject_id uuid,
  p_preferred_staff_id uuid,p_original_session_id uuid,p_reservation_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE staff_ids uuid[]; assigned_staff_id uuid;
BEGIN
  IF p_start_at IS NULL OR p_end_at IS NULL OR p_end_at<=p_start_at THEN RAISE EXCEPTION 'Invalid booking interval'; END IF;
  IF p_session_type NOT IN ('DRAFTING','TRIAL_SESSION','SUBSIDY_INTERVIEW') THEN RAISE EXCEPTION 'Invalid booking type'; END IF;
  IF p_session_type='DRAFTING' AND p_subject_id IS NULL THEN RAISE EXCEPTION 'Subject ID is required for drafting sessions'; END IF;
  -- All participating booking/hold paths lock staff in the same order. Recheck
  -- with a new statement after waiting; an earlier calendar read is advisory.
  PERFORM s.id FROM public.staff s WHERE s.status='ACTIVE' ORDER BY s.id FOR UPDATE;
  SELECT slot.available_staff_ids INTO staff_ids FROM private.booking_slots(
    (p_start_at AT TIME ZONE 'Australia/Adelaide')::date,(p_start_at AT TIME ZONE 'Australia/Adelaide')::date,
    p_session_type,p_subject_id,ceil(extract(epoch FROM (p_end_at-p_start_at))/60)::integer,
    false,p_original_session_id,p_reservation_id,p_start_at) slot LIMIT 1;
  SELECT member INTO assigned_staff_id FROM unnest(staff_ids) member
    WHERE p_preferred_staff_id IS NULL OR member=p_preferred_staff_id ORDER BY member LIMIT 1;
  IF assigned_staff_id IS NULL THEN RAISE EXCEPTION 'No staff available for this slot'; END IF;
  RETURN assigned_staff_id;
END;
$$;

CREATE FUNCTION public.reserve_booking_slot(
  p_start_at timestamptz,p_end_at timestamptz,p_session_type public.session_type,
  p_subject_id uuid DEFAULT NULL,p_staff_id uuid DEFAULT NULL,p_original_session_id uuid DEFAULT NULL,
  p_reservation_id uuid DEFAULT NULL,p_reserved_by uuid DEFAULT auth.uid()
) RETURNS public.slot_reservations LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE assigned_staff_id uuid; held public.slot_reservations;
BEGIN
  IF p_reserved_by IS NULL OR ((SELECT auth.role()) IS DISTINCT FROM 'service_role'
    AND p_reserved_by IS DISTINCT FROM (SELECT auth.uid())) THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_reservation_id IS NOT NULL THEN
    SELECT * INTO held FROM public.slot_reservations WHERE id=p_reservation_id
      AND reserved_by=p_reserved_by AND expires_at>now() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reservation expired, not found or forbidden'; END IF;
  END IF;
  PERFORM private.assert_booking_context(p_session_type,p_original_session_id,NULL);
  assigned_staff_id:=private.claim_booking_staff(p_session_type,p_start_at,p_end_at,p_subject_id,
    p_staff_id,p_original_session_id,p_reservation_id);
  IF p_reservation_id IS NULL THEN
    INSERT INTO public.slot_reservations(start_at,end_at,session_type,subject_id,staff_id,reserved_by,expires_at)
    VALUES(p_start_at,p_end_at,p_session_type,p_subject_id,assigned_staff_id,p_reserved_by,now()+interval '10 minutes')
    RETURNING * INTO held;
  ELSE
    UPDATE public.slot_reservations SET start_at=p_start_at,end_at=p_end_at,session_type=p_session_type,
      subject_id=p_subject_id,staff_id=assigned_staff_id,expires_at=now()+interval '10 minutes'
    WHERE id=p_reservation_id RETURNING * INTO held;
  END IF;
  RETURN held;
END;
$$;
REVOKE ALL ON FUNCTION private.claim_booking_staff(public.session_type,timestamptz,timestamptz,uuid,uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.reserve_booking_slot(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_booking_slot(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid,uuid,uuid)
TO authenticated,service_role;

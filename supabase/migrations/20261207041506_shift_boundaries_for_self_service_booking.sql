-- The gap between appointments and the margin at a shift's edges are separate.
INSERT INTO public.booking_settings (setting_key, setting_value, description)
VALUES (
  'shift_edge_buffer_minutes',
  '15',
  'Minutes reserved at the start and end of each staffed Admin Shift for self-service bookings'
)
ON CONFLICT (setting_key) DO NOTHING;

ALTER TABLE public.booking_settings ADD CONSTRAINT booking_settings_valid_shift_edge_buffer
CHECK (
  setting_key <> 'shift_edge_buffer_minutes'
  OR CASE WHEN setting_value ~ '^[0-9]{1,10}$' THEN setting_value::numeric <= 2147483647 ELSE false END
);

CREATE FUNCTION private.booking_shift_edge_buffer()
RETURNS interval
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.make_interval(mins => COALESCE((
    SELECT setting_value::integer FROM public.booking_settings
    WHERE setting_key = 'shift_edge_buffer_minutes'
  ), 15));
$$;

REVOKE ALL ON FUNCTION private.booking_shift_edge_buffer() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.admin_shift_booking_staff(
  p_start_at timestamptz,
  p_end_at timestamptz
)
RETURNS TABLE(staff_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT DISTINCT assignment.staff_id
  FROM public.sessions shift
  JOIN public.sessions_staff assignment ON assignment.session_id = shift.id
  JOIN public.staff member ON member.id = assignment.staff_id
  CROSS JOIN (SELECT private.booking_shift_edge_buffer() AS padding) settings
  WHERE shift.type = 'ADMIN_SHIFT'
    AND shift.status = 'ACTIVE'
    AND shift.calendar_tombstone_until IS NULL
    AND member.status = 'ACTIVE'
    AND NOT assignment.planned_absence
    AND shift.start_at <= p_start_at - settings.padding
    AND shift.end_at >= p_end_at + settings.padding;
$$;

CREATE OR REPLACE FUNCTION private.booking_slots(
  p_start_date date,
  p_end_date date,
  p_session_type public.session_type,
  p_subject_id uuid,
  p_duration_minutes integer,
  p_bypass_date_restrictions boolean,
  p_original_session_id uuid,
  p_reservation_id uuid,
  p_exact_start_at timestamptz
)
RETURNS TABLE(start_at timestamptz, end_at timestamptz, available_staff_ids uuid[], is_available boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  venue_timezone text := public.scheduling_venue_timezone();
  padding interval := private.booking_shift_edge_buffer();
  duration interval;
  min_date date := (now() AT TIME ZONE venue_timezone)::date + COALESCE((
    SELECT setting_value::integer FROM public.booking_settings
    WHERE setting_key = 'min_advance_booking_days'
  ), 1);
  bypass_dates boolean := COALESCE(p_bypass_date_restrictions, false)
    AND (p_session_type = 'DRAFTING' OR p_exact_start_at IS NOT NULL);
BEGIN
  IF p_duration_minutes IS NULL OR p_duration_minutes <= 0 THEN
    RAISE EXCEPTION 'Invalid session duration';
  END IF;
  IF p_session_type IS NULL OR p_session_type NOT IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW', 'DRAFTING') THEN
    RETURN;
  END IF;

  duration := pg_catalog.make_interval(mins => p_duration_minutes);
  IF NOT bypass_dates THEN
    p_start_date := GREATEST(p_start_date, min_date);
  END IF;

  RETURN QUERY
  WITH candidate_starts AS (
    SELECT DISTINCT slot.starts_at
    FROM public.sessions shift
    CROSS JOIN LATERAL pg_catalog.generate_series(
      shift.start_at + padding, shift.end_at - padding - duration, duration
    ) slot(starts_at)
    WHERE p_exact_start_at IS NULL
      AND shift.type = 'ADMIN_SHIFT'
      AND shift.status = 'ACTIVE'
      AND shift.calendar_tombstone_until IS NULL
      AND shift.start_at < ((p_end_date + 1)::timestamp AT TIME ZONE venue_timezone)
      AND shift.end_at > (p_start_date::timestamp AT TIME ZONE venue_timezone)
    UNION ALL
    SELECT p_exact_start_at WHERE p_exact_start_at IS NOT NULL
  )
  SELECT candidate.starts_at, candidate.starts_at + duration, available.ids, true
  FROM candidate_starts candidate
  CROSS JOIN LATERAL (
    SELECT pg_catalog.array_agg(member.id ORDER BY member.id) AS ids
    FROM private.available_admin_shift_booking_staff(
      candidate.starts_at, candidate.starts_at + duration, p_original_session_id, p_reservation_id
    ) eligible
    JOIN public.staff member ON member.id = eligible.staff_id
    WHERE p_session_type <> 'DRAFTING'
      OR (
        member.drafting_availability
        AND (p_subject_id IS NULL OR EXISTS (
          SELECT 1 FROM public.staff_subjects subject
          WHERE subject.staff_id = member.id AND subject.subject_id = p_subject_id
        ))
        AND NOT EXISTS (
          SELECT 1 FROM public.booking_staff_unavailability blockout
          WHERE blockout.staff_id = member.id
            AND blockout.start_at < candidate.starts_at + duration
            AND blockout.end_at > candidate.starts_at
        )
      )
  ) available
  WHERE (candidate.starts_at AT TIME ZONE venue_timezone)::date BETWEEN p_start_date AND p_end_date
    AND (bypass_dates OR candidate.starts_at >= now())
    AND pg_catalog.cardinality(available.ids) > 0
  ORDER BY candidate.starts_at;
END;
$$;

-- Keep the internal legacy overloads on the same coverage and result contract.
CREATE OR REPLACE FUNCTION private.admin_shift_booking_slots(
  p_start_date date, p_end_date date, p_duration_minutes integer,
  p_original_session_id uuid, p_reservation_id uuid
)
RETURNS TABLE(start_at timestamptz, end_at timestamptz, available_staff_ids uuid[], is_available boolean)
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT * FROM private.booking_slots(p_start_date, p_end_date, 'TRIAL_SESSION',
    NULL, p_duration_minutes, false, p_original_session_id, p_reservation_id, NULL);
$$;

CREATE OR REPLACE FUNCTION private.admin_shift_booking_slots(
  p_start_date date, p_end_date date, p_duration_minutes integer
)
RETURNS TABLE(start_at timestamptz, end_at timestamptz, available_staff_ids uuid[], is_available boolean)
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT * FROM private.admin_shift_booking_slots(p_start_date, p_end_date, p_duration_minutes, NULL, NULL);
$$;

-- The wrappers retain their authorization, hold, and transactional claim
-- logic. Compute the local dates from the same clock used by slot listing.
DO $migration$
DECLARE
  target regprocedure;
  definition text;
  updated_definition text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'private.claim_booking_staff(public.session_type,timestamptz,timestamptz,uuid,uuid,uuid,uuid)'::regprocedure,
    'private.claim_admin_shift_booking_staff(timestamptz,timestamptz,uuid,uuid,uuid)'::regprocedure,
    'public.get_booking_available_staff(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid)'::regprocedure,
    'public.reschedule_session(uuid,uuid,public.session_type,timestamptz,timestamptz,uuid,uuid,uuid,uuid,boolean)'::regprocedure,
    'public.create_booking_session(public.session_type,uuid,timestamptz,timestamptz,uuid,uuid,uuid,uuid,boolean)'::regprocedure,
    'public.assign_staff_to_booking(public.session_type,timestamptz,timestamptz,uuid[],uuid)'::regprocedure
  ] LOOP
    definition := pg_catalog.pg_get_functiondef(target);
    updated_definition := replace(definition, 'AT TIME ZONE ''Australia/Adelaide''', 'AT TIME ZONE public.scheduling_venue_timezone()');
    IF updated_definition = definition THEN
      RAISE EXCEPTION 'Expected venue clock in %', target;
    END IF;
    updated_definition := replace(updated_definition, 'v_day_end := v_day_start + INTERVAL ''1 day'';',
      'v_day_end := ((p_start_at AT TIME ZONE public.scheduling_venue_timezone())::date + 1)::timestamp AT TIME ZONE public.scheduling_venue_timezone();');
    EXECUTE updated_definition;
  END LOOP;

  definition := pg_catalog.pg_get_functiondef(
    'public.admin_meeting_warnings(public.session_type,timestamptz,timestamptz,uuid[],uuid,uuid)'::regprocedure
  );
  updated_definition := replace(definition, 'AT TIME ZONE ''Australia/Adelaide''', 'AT TIME ZONE public.scheduling_venue_timezone()');
  definition := replace(updated_definition,
    $old$SELECT s.id, 'Outside opening hours' FROM selected s CROSS JOIN local_time t
  WHERE NOT EXISTS (SELECT 1 FROM public.opening_hours h WHERE h.is_active AND h.day_of_week=extract(dow FROM t.a)::integer AND h.start_time<=t.a::time AND h.end_time>=t.b::time AND t.a::date=t.b::date)$old$,
    $new$SELECT s.id, 'Outside the staffed Admin Shift booking window' FROM selected s
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.sessions shift
    JOIN public.sessions_staff assignment ON assignment.session_id = shift.id
    CROSS JOIN (
      SELECT make_interval(mins => COALESCE((
        SELECT setting_value::integer FROM public.booking_settings
        WHERE setting_key = 'shift_edge_buffer_minutes'
      ), 15)) AS padding
    ) settings
    WHERE shift.type = 'ADMIN_SHIFT' AND shift.status = 'ACTIVE'
      AND shift.calendar_tombstone_until IS NULL
      AND assignment.staff_id = s.id AND NOT assignment.planned_absence
      AND shift.start_at <= p_start_at - settings.padding
      AND shift.end_at >= p_end_at + settings.padding
  )$new$);
  IF definition = updated_definition THEN
    RAISE EXCEPTION 'Expected legacy opening-hours warning';
  END IF;
  EXECUTE definition;
END;
$migration$;

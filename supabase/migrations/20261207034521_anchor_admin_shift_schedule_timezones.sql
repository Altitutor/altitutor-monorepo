ALTER TABLE public.admin_shift_schedule_revisions
  ADD COLUMN timezone text NOT NULL DEFAULT 'Australia/Adelaide'
  CHECK (public.is_scheduling_timezone(timezone));

-- Existing revisions retain the clock used to materialize their Sessions.
CREATE FUNCTION public.scheduling_venue_timezone()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT venue_timezone FROM public.vscheduling_venue_timezone;
$$;

REVOKE ALL ON FUNCTION public.scheduling_venue_timezone() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.scheduling_venue_timezone() TO anon, authenticated, service_role;

ALTER TABLE public.admin_shift_schedule_revisions
  ALTER COLUMN timezone SET DEFAULT public.scheduling_venue_timezone();


CREATE OR REPLACE FUNCTION public.normalize_admin_shift_bounds()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.session_start_date IS NULL THEN
    NEW.session_start_date := (pg_catalog.now() AT TIME ZONE public.scheduling_venue_timezone())::DATE;
  END IF;

  IF NEW.session_end_date IS NULL THEN
    NEW.session_end_date := (
      pg_catalog.date_trunc('year', NEW.session_start_date::TIMESTAMP)
      + INTERVAL '1 year'
      - INTERVAL '1 day'
    )::DATE;
  END IF;

  IF NEW.session_start_date > NEW.session_end_date THEN
    RAISE EXCEPTION 'Admin shift end date must be on or after its start date'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_admin_shift_schedule_projection(p_admin_shift_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_revision public.admin_shift_schedule_revisions%ROWTYPE;
  v_previous_shift_apply TEXT := pg_catalog.current_setting('app.admin_shift_schedule_apply', TRUE);
BEGIN
  SELECT revision.*
  INTO v_revision
  FROM public.admin_shift_schedule_revisions revision
  WHERE revision.admin_shift_id = p_admin_shift_id
    AND revision.superseded_at IS NULL
    AND revision.effective_to >= (pg_catalog.now() AT TIME ZONE revision.timezone)::DATE
  ORDER BY
    ((pg_catalog.now() AT TIME ZONE revision.timezone)::DATE BETWEEN revision.effective_from AND revision.effective_to) DESC,
    revision.effective_from ASC
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT revision.*
    INTO v_revision
    FROM public.admin_shift_schedule_revisions revision
    WHERE revision.admin_shift_id = p_admin_shift_id
      AND revision.superseded_at IS NULL
    ORDER BY revision.effective_to DESC, revision.effective_from DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM pg_catalog.set_config('app.admin_shift_schedule_apply', 'true', TRUE);

  UPDATE public.admin_shifts shift
  SET
    day_of_week = v_revision.day_of_week,
    start_time = pg_catalog.to_char(v_revision.start_time, 'HH24:MI'),
    end_time = pg_catalog.to_char(v_revision.end_time, 'HH24:MI'),
    status = v_revision.status
  WHERE shift.id = p_admin_shift_id
    AND (
      shift.day_of_week IS DISTINCT FROM v_revision.day_of_week
      OR shift.start_time::TIME IS DISTINCT FROM v_revision.start_time
      OR shift.end_time::TIME IS DISTINCT FROM v_revision.end_time
      OR shift.status IS DISTINCT FROM v_revision.status
    );

  PERFORM pg_catalog.set_config(
    'app.admin_shift_schedule_apply',
    COALESCE(v_previous_shift_apply, ''),
    TRUE
  );
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_catalog.set_config(
    'app.admin_shift_schedule_apply',
    COALESCE(v_previous_shift_apply, ''),
    TRUE
  );
  RAISE;
END;
$$;

CREATE OR REPLACE FUNCTION public.precreate_admin_shift_sessions(
  start_date DATE,
  end_date DATE,
  p_created_by UUID DEFAULT NULL,
  p_admin_shift_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  d DATE;
  a RECORD;
  inserted_count INTEGER := 0;
  new_session_id UUID;
  s_at TIMESTAMPTZ;
  e_at TIMESTAMPTZ;
  actual_start_date DATE;
  actual_end_date DATE;
  window_start DATE;
  window_end DATE;
  v_previous_assignment_source TEXT := pg_catalog.current_setting('app.sessions_staff_assignment_source', TRUE);
  v_previous_schedule_apply TEXT := pg_catalog.current_setting('app.class_schedule_apply', TRUE);
BEGIN
  IF p_admin_shift_id IS NULL AND start_date IS NULL AND end_date IS NULL THEN
    actual_start_date := (pg_catalog.now() AT TIME ZONE public.scheduling_venue_timezone())::DATE;
    actual_end_date := (
      pg_catalog.date_trunc('year', actual_start_date::TIMESTAMP)
      + INTERVAL '1 year'
      - INTERVAL '1 day'
    )::DATE;
  ELSIF start_date IS NULL OR end_date IS NULL THEN
    RETURN 0;
  ELSE
    actual_start_date := start_date;
    actual_end_date := end_date;
  END IF;

  IF actual_start_date > actual_end_date THEN
    RETURN 0;
  END IF;

  PERFORM public.refresh_admin_shift_schedule_projection(shift.id)
  FROM public.admin_shifts shift
  WHERE (p_admin_shift_id IS NULL OR shift.id = p_admin_shift_id)
    AND shift.deleted_at IS NULL;

  PERFORM pg_catalog.set_config('app.class_schedule_apply', 'true', TRUE);
  PERFORM pg_catalog.set_config('app.sessions_staff_assignment_source', 'class_staff_sync', TRUE);

  FOR a IN
    SELECT
      revision.admin_shift_id,
      revision.day_of_week,
      revision.start_time,
      revision.end_time,
      revision.effective_from,
      revision.effective_to,
      revision.timezone
    FROM public.admin_shift_schedule_revisions revision
    JOIN public.admin_shifts shift ON shift.id = revision.admin_shift_id
    WHERE revision.superseded_at IS NULL
      AND revision.status = 'ACTIVE'
      AND shift.deleted_at IS NULL
      AND (p_admin_shift_id IS NULL OR revision.admin_shift_id = p_admin_shift_id)
  LOOP
    window_start := GREATEST(actual_start_date, a.effective_from);
    window_end := LEAST(actual_end_date, a.effective_to);
    d := window_start;

    WHILE d <= window_end LOOP
      IF EXTRACT(DOW FROM d)::INTEGER = a.day_of_week THEN
        s_at := (d + a.start_time) AT TIME ZONE a.timezone;
        e_at := (d + a.end_time) AT TIME ZONE a.timezone;

        SELECT session.id
        INTO new_session_id
        FROM public.sessions session
        WHERE session.admin_shift_id = a.admin_shift_id
          AND session.start_at = s_at
          AND session.end_at = e_at
        LIMIT 1;

        IF new_session_id IS NULL THEN
          INSERT INTO public.sessions (
            id,
            start_at,
            end_at,
            type,
            admin_shift_id,
            status,
            schedule_origin,
            is_schedule_exception,
            original_start_at,
            original_end_at
          ) VALUES (
            pg_catalog.gen_random_uuid(),
            s_at,
            e_at,
            'ADMIN_SHIFT',
            a.admin_shift_id,
            'ACTIVE',
            'GENERATED',
            FALSE,
            s_at,
            e_at
          )
          RETURNING id INTO new_session_id;
          inserted_count := inserted_count + 1;

          INSERT INTO public.sessions_staff (id, session_id, staff_id, type, created_by)
          SELECT
            pg_catalog.gen_random_uuid(),
            new_session_id,
            assignment.staff_id,
            'MAIN_TUTOR',
            p_created_by
          FROM public.admin_shifts_staff assignment
          WHERE assignment.admin_shift_id = a.admin_shift_id
            AND assignment.assigned_at <= s_at
            AND (assignment.unassigned_at IS NULL OR assignment.unassigned_at > s_at)
          ON CONFLICT (session_id, staff_id) DO NOTHING;
        END IF;
      END IF;
      d := d + 1;
    END LOOP;
  END LOOP;

  PERFORM pg_catalog.set_config('app.class_schedule_apply', COALESCE(v_previous_schedule_apply, ''), TRUE);
  PERFORM pg_catalog.set_config(
    'app.sessions_staff_assignment_source',
    COALESCE(v_previous_assignment_source, ''),
    TRUE
  );
  RETURN inserted_count;
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_catalog.set_config('app.class_schedule_apply', COALESCE(v_previous_schedule_apply, ''), TRUE);
  PERFORM pg_catalog.set_config(
    'app.sessions_staff_assignment_source',
    COALESCE(v_previous_assignment_source, ''),
    TRUE
  );
  RAISE;
END;
$$;

CREATE OR REPLACE FUNCTION public.preview_admin_shift_schedule(p_proposal JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_shift_id UUID := NULLIF(p_proposal->>'admin_shift_id', '')::UUID;
  v_day SMALLINT := NULLIF(p_proposal->>'day_of_week', '')::SMALLINT;
  v_start TIME := NULLIF(p_proposal->>'start_time', '')::TIME;
  v_end TIME := NULLIF(p_proposal->>'end_time', '')::TIME;
  v_status TEXT := COALESCE(NULLIF(p_proposal->>'status', ''), 'ACTIVE');
  v_start_date DATE := (p_proposal->>'start_date')::DATE;
  v_end_date DATE := (p_proposal->>'end_date')::DATE;
  v_effective_from DATE := COALESCE((p_proposal->>'effective_from')::DATE, v_start_date);
  v_timezone TEXT := COALESCE(
    NULLIF(p_proposal->>'timezone', ''),
    (
      SELECT revision.timezone
      FROM public.admin_shift_schedule_revisions revision
      WHERE revision.admin_shift_id = v_shift_id
        AND revision.superseded_at IS NULL
      ORDER BY
        (v_effective_from BETWEEN revision.effective_from AND revision.effective_to) DESC,
        revision.effective_from DESC
      LIMIT 1
    ),
    public.scheduling_venue_timezone()
  );
  v_date DATE;
  v_start_at TIMESTAMPTZ;
  v_end_at TIMESTAMPTZ;
  v_occurrences JSONB := '[]'::JSONB;
  v_reconciled_occurrences JSONB := '[]'::JSONB;
  v_removals JSONB := '[]'::JSONB;
  v_conflicts JSONB := '[]'::JSONB;
  v_row JSONB;
  v_session RECORD;
  v_create_count INTEGER := 0;
  v_preserve_count INTEGER := 0;
  v_cancel_count INTEGER := 0;
  v_protected_count INTEGER := 0;
BEGIN
  IF CURRENT_USER NOT IN ('postgres', 'service_role')
     AND NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'ADMINSTAFF access required' USING ERRCODE = '42501';
  END IF;

  IF v_shift_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_shifts shift WHERE shift.id = v_shift_id
  ) THEN
    RAISE EXCEPTION 'Admin shift not found' USING ERRCODE = 'P0001';
  END IF;

  IF v_status NOT IN ('ACTIVE', 'INACTIVE')
     OR v_day IS NULL
     OR v_day NOT BETWEEN 0 AND 6
     OR v_start IS NULL
     OR v_end IS NULL
     OR v_start >= v_end THEN
    RAISE EXCEPTION 'An Admin shift requires a valid weekday and time range'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_start_date IS NULL OR v_end_date IS NULL OR v_start_date > v_end_date THEN
    RAISE EXCEPTION 'A valid Admin shift start and end date are required'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_effective_from < v_start_date OR v_effective_from > v_end_date THEN
    RAISE EXCEPTION 'The schedule effective date must fall within the Admin shift bounds'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_scheduling_timezone(v_timezone) THEN
    RAISE EXCEPTION 'Unknown Admin shift timezone: %', v_timezone USING ERRCODE = 'P0001';
  END IF;

  IF v_effective_from < (pg_catalog.now() AT TIME ZONE v_timezone)::DATE THEN
    RAISE EXCEPTION 'The schedule effective date must be today or later'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_status = 'ACTIVE' THEN
    v_date := v_effective_from;
    WHILE v_date <= v_end_date LOOP
      IF EXTRACT(DOW FROM v_date)::INTEGER = v_day THEN
        v_start_at := (v_date + v_start) AT TIME ZONE v_timezone;
        v_end_at := (v_date + v_end) AT TIME ZONE v_timezone;
        v_occurrences := v_occurrences || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'start_at', v_start_at,
          'end_at', v_end_at,
          'action', 'CREATE'
        ));
      END IF;
      v_date := v_date + 1;
    END LOOP;
  END IF;

  IF pg_catalog.jsonb_array_length(v_occurrences) > 1000 THEN
    RAISE EXCEPTION 'An Admin shift cannot contain more than 1000 Sessions'
      USING ERRCODE = 'P0001';
  END IF;

  FOR v_row IN SELECT value FROM pg_catalog.jsonb_array_elements(v_occurrences)
  LOOP
    IF EXISTS (
      SELECT 1
      FROM public.sessions session
      WHERE session.admin_shift_id = v_shift_id
        AND (
          (session.start_at = (v_row->>'start_at')::TIMESTAMPTZ AND session.end_at = (v_row->>'end_at')::TIMESTAMPTZ)
          OR (
            session.is_schedule_exception
            AND session.original_start_at = (v_row->>'start_at')::TIMESTAMPTZ
            AND session.original_end_at = (v_row->>'end_at')::TIMESTAMPTZ
          )
        )
    ) THEN
      v_row := pg_catalog.jsonb_set(v_row, '{action}', '"PRESERVE"'::JSONB);
      v_preserve_count := v_preserve_count + 1;
    ELSE
      v_create_count := v_create_count + 1;
    END IF;
    v_reconciled_occurrences := v_reconciled_occurrences || pg_catalog.jsonb_build_array(v_row);
  END LOOP;

  FOR v_session IN
    SELECT session.id, session.start_at, session.end_at
    FROM public.sessions session
    WHERE session.admin_shift_id = v_shift_id
      AND session.type = 'ADMIN_SHIFT'::public.session_type
      AND session.status = 'ACTIVE'
      AND session.calendar_tombstone_until IS NULL
      AND session.start_at >= v_effective_from::TIMESTAMP AT TIME ZONE v_timezone
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_array_elements(v_occurrences) planned
        WHERE (
          (planned->>'start_at')::TIMESTAMPTZ = session.start_at
          AND (planned->>'end_at')::TIMESTAMPTZ = session.end_at
        ) OR (
          session.is_schedule_exception
          AND (planned->>'start_at')::TIMESTAMPTZ = session.original_start_at
          AND (planned->>'end_at')::TIMESTAMPTZ = session.original_end_at
        )
      )
    ORDER BY session.start_at, session.id
  LOOP
    IF public.is_pristine_generated_admin_shift_session(v_session.id) THEN
      v_cancel_count := v_cancel_count + 1;
      v_removals := v_removals || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'session_id', v_session.id,
        'start_at', v_session.start_at,
        'end_at', v_session.end_at,
        'action', 'CANCEL'
      ));
    ELSE
      v_protected_count := v_protected_count + 1;
      v_removals := v_removals || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'session_id', v_session.id,
        'start_at', v_session.start_at,
        'end_at', v_session.end_at,
        'action', 'PROTECTED'
      ));
    END IF;
  END LOOP;

  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'type', conflict_type,
    'message', conflict_message
  ) ORDER BY conflict_type, conflict_message), '[]'::JSONB)
  INTO v_conflicts
  FROM (
    SELECT DISTINCT
      'STAFF'::TEXT AS conflict_type,
      'An assigned staff member is already attached to another Session at ' || (planned->>'start_at') AS conflict_message
    FROM pg_catalog.jsonb_array_elements(v_reconciled_occurrences) planned
    JOIN public.admin_shifts_staff own_staff
      ON own_staff.admin_shift_id = v_shift_id
      AND own_staff.unassigned_at IS NULL
    JOIN public.sessions_staff other_staff ON other_staff.staff_id = own_staff.staff_id
    JOIN public.sessions other ON other.id = other_staff.session_id
      AND other.status = 'ACTIVE'
      AND other.calendar_tombstone_until IS NULL
      AND other.admin_shift_id IS DISTINCT FROM v_shift_id
      AND other.start_at < (planned->>'end_at')::TIMESTAMPTZ
      AND other.end_at > (planned->>'start_at')::TIMESTAMPTZ
  ) conflict_rows;

  RETURN pg_catalog.jsonb_build_object(
    'timezone', v_timezone,
    'proposal_hash', encode(extensions.digest(pg_catalog.jsonb_build_object(
      'proposal', p_proposal,
      'timezone', v_timezone,
      'occurrences', v_reconciled_occurrences,
      'removals', v_removals
    )::TEXT, 'sha256'), 'hex'),
    'counts', pg_catalog.jsonb_build_object(
      'create', v_create_count,
      'cancel', v_cancel_count,
      'preserve', v_preserve_count,
      'protected', v_protected_count
    ),
    'occurrences', v_reconciled_occurrences,
    'removals', v_removals,
    'conflicts', v_conflicts
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_admin_shift_schedule(
  p_proposal JSONB,
  p_expected_proposal_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_plan JSONB;
  v_shift_id UUID := NULLIF(p_proposal->>'admin_shift_id', '')::UUID;
  v_effective_from DATE := (p_proposal->>'effective_from')::DATE;
  v_start_date DATE := (p_proposal->>'start_date')::DATE;
  v_end_date DATE := (p_proposal->>'end_date')::DATE;
  v_timezone TEXT;
  v_status TEXT := COALESCE(NULLIF(p_proposal->>'status', ''), 'ACTIVE');
  v_revision_id UUID := pg_catalog.gen_random_uuid();
  v_created_by UUID := (SELECT public.current_staff_id());
  v_occurrence JSONB;
  v_session_id UUID;
  v_previous_assignment_source TEXT := pg_catalog.current_setting('app.sessions_staff_assignment_source', TRUE);
  v_previous_shift_apply TEXT := pg_catalog.current_setting('app.admin_shift_schedule_apply', TRUE);
  v_previous_class_apply TEXT := pg_catalog.current_setting('app.class_schedule_apply', TRUE);
BEGIN
  IF v_shift_id IS NULL THEN
    RAISE EXCEPTION 'An Admin shift id is required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_shift_id::TEXT, 0));
  v_plan := public.preview_admin_shift_schedule(p_proposal);
  v_timezone := v_plan->>'timezone';
  IF v_plan->>'proposal_hash' IS DISTINCT FROM p_expected_proposal_hash THEN
    RAISE EXCEPTION 'The Admin shift changed after preview; preview it again'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.set_config('app.admin_shift_schedule_apply', 'true', TRUE);
  PERFORM pg_catalog.set_config('app.class_schedule_apply', 'true', TRUE);
  PERFORM pg_catalog.set_config('app.sessions_staff_assignment_source', 'class_staff_sync', TRUE);

  UPDATE public.admin_shift_schedule_revisions
  SET superseded_at = pg_catalog.now()
  WHERE admin_shift_id = v_shift_id
    AND superseded_at IS NULL
    AND effective_from >= v_effective_from;

  UPDATE public.admin_shift_schedule_revisions
  SET effective_to = v_effective_from - 1
  WHERE admin_shift_id = v_shift_id
    AND superseded_at IS NULL
    AND effective_from < v_effective_from
    AND effective_to >= v_effective_from;

  INSERT INTO public.admin_shift_schedule_revisions (
    id,
    admin_shift_id,
    day_of_week,
    start_time,
    end_time,
    status,
    effective_from,
    effective_to,
    timezone,
    created_by
  ) VALUES (
    v_revision_id,
    v_shift_id,
    (p_proposal->>'day_of_week')::SMALLINT,
    (p_proposal->>'start_time')::TIME,
    (p_proposal->>'end_time')::TIME,
    v_status,
    v_effective_from,
    v_end_date,
    v_timezone,
    v_created_by
  );

  UPDATE public.admin_shifts
  SET
    session_start_date = v_start_date,
    session_end_date = v_end_date
  WHERE id = v_shift_id;

  UPDATE public.sessions session
  SET
    status = 'INACTIVE',
    calendar_tombstone_until = pg_catalog.now() + INTERVAL '90 days'
  WHERE session.admin_shift_id = v_shift_id
    AND session.type = 'ADMIN_SHIFT'::public.session_type
    AND session.status = 'ACTIVE'
    AND session.start_at >= v_effective_from::TIMESTAMP AT TIME ZONE v_timezone
    AND public.is_pristine_generated_admin_shift_session(session.id)
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.jsonb_array_elements(v_plan->'occurrences') planned
      WHERE (
        (planned->>'start_at')::TIMESTAMPTZ = session.start_at
        AND (planned->>'end_at')::TIMESTAMPTZ = session.end_at
      ) OR (
        session.is_schedule_exception
        AND (planned->>'start_at')::TIMESTAMPTZ = session.original_start_at
        AND (planned->>'end_at')::TIMESTAMPTZ = session.original_end_at
      )
    );

  UPDATE public.sessions session
  SET
    status = 'ACTIVE',
    calendar_tombstone_until = NULL
  WHERE session.admin_shift_id = v_shift_id
    AND public.is_pristine_generated_admin_shift_session(session.id)
    AND EXISTS (
      SELECT 1
      FROM pg_catalog.jsonb_array_elements(v_plan->'occurrences') planned
      WHERE planned->>'action' = 'PRESERVE'
        AND (planned->>'start_at')::TIMESTAMPTZ = session.start_at
        AND (planned->>'end_at')::TIMESTAMPTZ = session.end_at
    )
    AND (
      session.status IS DISTINCT FROM 'ACTIVE'
      OR session.calendar_tombstone_until IS NOT NULL
    );

  FOR v_occurrence IN
    SELECT value
    FROM pg_catalog.jsonb_array_elements(v_plan->'occurrences')
    WHERE value->>'action' = 'CREATE'
  LOOP
    INSERT INTO public.sessions (
      id,
      start_at,
      end_at,
      type,
      admin_shift_id,
      status,
      schedule_origin,
      is_schedule_exception,
      original_start_at,
      original_end_at
    ) VALUES (
      pg_catalog.gen_random_uuid(),
      (v_occurrence->>'start_at')::TIMESTAMPTZ,
      (v_occurrence->>'end_at')::TIMESTAMPTZ,
      'ADMIN_SHIFT',
      v_shift_id,
      'ACTIVE',
      'GENERATED',
      FALSE,
      (v_occurrence->>'start_at')::TIMESTAMPTZ,
      (v_occurrence->>'end_at')::TIMESTAMPTZ
    )
    RETURNING id INTO v_session_id;

    INSERT INTO public.sessions_staff (id, session_id, staff_id, type, created_by)
    SELECT
      pg_catalog.gen_random_uuid(),
      v_session_id,
      assignment.staff_id,
      'MAIN_TUTOR',
      v_created_by
    FROM public.admin_shifts_staff assignment
    WHERE assignment.admin_shift_id = v_shift_id
      AND assignment.assigned_at <= (v_occurrence->>'start_at')::TIMESTAMPTZ
      AND (
        assignment.unassigned_at IS NULL
        OR assignment.unassigned_at > (v_occurrence->>'start_at')::TIMESTAMPTZ
      )
    ON CONFLICT (session_id, staff_id) DO NOTHING;
  END LOOP;

  PERFORM public.refresh_admin_shift_schedule_projection(v_shift_id);
  PERFORM pg_catalog.set_config(
    'app.admin_shift_schedule_apply',
    COALESCE(v_previous_shift_apply, ''),
    TRUE
  );
  PERFORM pg_catalog.set_config('app.class_schedule_apply', COALESCE(v_previous_class_apply, ''), TRUE);
  PERFORM pg_catalog.set_config(
    'app.sessions_staff_assignment_source',
    COALESCE(v_previous_assignment_source, ''),
    TRUE
  );
  RETURN v_plan;
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_catalog.set_config(
    'app.admin_shift_schedule_apply',
    COALESCE(v_previous_shift_apply, ''),
    TRUE
  );
  PERFORM pg_catalog.set_config('app.class_schedule_apply', COALESCE(v_previous_class_apply, ''), TRUE);
  PERFORM pg_catalog.set_config(
    'app.sessions_staff_assignment_source',
    COALESCE(v_previous_assignment_source, ''),
    TRUE
  );
  RAISE;
END;
$$;

CREATE OR REPLACE VIEW admin_reporting.admin_shift_schedule_revisions
WITH (security_barrier = TRUE) AS
SELECT
  id, admin_shift_id, day_of_week, start_time, end_time, status,
  effective_from, effective_to, created_at, created_by, superseded_at, timezone
FROM public.admin_shift_schedule_revisions;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'daily-admin-shift-session-creation',
      '0 15 * * *',
      $cron$
      SELECT public.precreate_admin_shift_sessions(
        (pg_catalog.now() AT TIME ZONE public.scheduling_venue_timezone())::DATE,
        ((pg_catalog.now() AT TIME ZONE public.scheduling_venue_timezone())::DATE + INTERVAL '8 weeks')::DATE,
        NULL,
        NULL
      );
      $cron$
    );
  END IF;
END;
$$;

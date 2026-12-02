-- Explicit AdminStaff billing intent is independent of the replacement link.
-- NULL preserves the historical treatment of legacy StudentWeb/AdminWeb rows.
ALTER TABLE public.sessions_students
  ADD COLUMN absence_billing_treatment text,
  ADD CONSTRAINT sessions_students_absence_billing_treatment_check
    CHECK (absence_billing_treatment IS NULL OR
      (planned_absence AND absence_billing_treatment IN ('charge', 'credit')));

-- A replacement charge can require separate credits on two assignments.
ALTER TABLE public.session_billing_adjustments
  ADD COLUMN additional_dependency_id uuid REFERENCES public.session_billing_adjustments(id) ON DELETE RESTRICT,
  ADD CONSTRAINT session_billing_adjustments_additional_dependency_check
    CHECK (additional_dependency_id IS NULL OR additional_dependency_id <> id);

CREATE FUNCTION private.clear_absence_billing_treatment()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NOT NEW.planned_absence THEN
    NEW.absence_billing_treatment := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.clear_absence_billing_treatment() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER clear_absence_billing_treatment
BEFORE UPDATE OF planned_absence ON public.sessions_students
FOR EACH ROW EXECUTE FUNCTION private.clear_absence_billing_treatment();

CREATE FUNCTION public.derive_session_absence_billing_treatment(
  p_planned_absence boolean,
  p_is_credited boolean,
  p_is_rescheduled boolean,
  p_explicit_treatment text
)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT COALESCE(p_explicit_treatment,
    public.derive_session_absence_billing_treatment(p_planned_absence, p_is_credited, p_is_rescheduled));
$$;
REVOKE ALL ON FUNCTION public.derive_session_absence_billing_treatment(boolean,boolean,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.derive_session_absence_billing_treatment(boolean,boolean,boolean,text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.session_student_is_chargeable(
  p_sessions_students_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session_id uuid;
  v_student_id uuid;
  v_planned_absence boolean;
  v_is_credited boolean;
  v_is_rescheduled boolean;
  v_explicit_treatment text;
  v_was_trial boolean;
  v_billing_type public.billing_type;
  v_session_active boolean;
  v_attended boolean;
  v_actual_was_trial boolean;
  v_treatment text;
BEGIN
  SELECT
    ss.session_id,
    ss.student_id,
    ss.planned_absence,
    ss.is_credited,
    ss.is_rescheduled,
    ss.absence_billing_treatment,
    ss.was_trial,
    s.billing_type,
    s.status = 'ACTIVE' AND s.calendar_tombstone_until IS NULL
  INTO
    v_session_id,
    v_student_id,
    v_planned_absence,
    v_is_credited,
    v_is_rescheduled,
    v_explicit_treatment,
    v_was_trial,
    v_billing_type,
    v_session_active
  FROM public.sessions_students ss
  JOIN public.sessions s ON s.id = ss.session_id
  WHERE ss.id = p_sessions_students_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session student assignment not found: %', p_sessions_students_id;
  END IF;

  SELECT
    COALESCE(bool_or(tlsa.attended), false),
    COALESCE(bool_or(tlsa.was_trial), false)
  INTO v_attended, v_actual_was_trial
  FROM public.tutor_logs tl
  JOIN public.tutor_logs_student_attendance tlsa ON tlsa.tutor_log_id = tl.id
  WHERE tl.session_id = v_session_id
    AND tlsa.student_id = v_student_id;

  v_treatment := public.derive_session_absence_billing_treatment(
    v_planned_absence,
    v_is_credited,
    v_is_rescheduled,
    v_explicit_treatment
  );

  RETURN public.session_billing_obligation_is_chargeable(
    v_session_active, v_billing_type, v_was_trial, v_actual_was_trial,
    v_attended, v_planned_absence, v_treatment
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_session_billing_adjustment(
  p_sessions_students_id uuid,
  p_created_by uuid,
  p_reason_category text,
  p_reason_note text DEFAULT NULL,
  p_depends_on_adjustment_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_chargeable boolean;
  v_source_line public.invoice_items%ROWTYPE;
  v_source_credit public.credit_notes%ROWTYPE;
  v_kind public.session_billing_adjustment_kind;
  v_source_id uuid;
  v_idempotency_key text;
  v_adjustment_id uuid;
  v_next_attempt_at timestamptz;
BEGIN
  IF p_reason_category NOT IN (
    'approved_absence', 'extended_absence', 'admin_discretion',
    'attendance_correction', 'late_enrolment', 'unplanned_attendance',
    'treatment_change', 'system_reconciliation'
  ) THEN
    RAISE EXCEPTION 'Invalid billing adjustment reason category: %', p_reason_category;
  END IF;

  PERFORM 1
  FROM public.sessions_students
  WHERE id = p_sessions_students_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session student assignment not found: %', p_sessions_students_id;
  END IF;

  v_is_chargeable := public.session_student_is_chargeable(p_sessions_students_id);

  SELECT ii.*
  INTO v_source_line
  FROM public.invoice_items ii
  JOIN public.invoices i ON i.id = ii.invoice_id
  WHERE ii.sessions_students_id = p_sessions_students_id
    AND ii.line_kind IN ('session_charge', 'restoration_charge')
    AND ii.is_fee = false
    AND ii.is_subsidy = false
    AND ii.deleted_at IS NULL
    AND i.deleted_at IS NULL
    AND i.status IN ('draft', 'open', 'paid')
  ORDER BY ii.created_at DESC, ii.id DESC
  LIMIT 1;

  IF v_source_line.id IS NOT NULL THEN
    SELECT cn.*
    INTO v_source_credit
    FROM public.credit_notes cn
    WHERE cn.source_invoice_item_id = v_source_line.id
      AND cn.status <> 'void'
    ORDER BY cn.created_at DESC, cn.id DESC
    LIMIT 1;
  END IF;

  IF NOT v_is_chargeable AND v_source_line.id IS NOT NULL
     AND v_source_credit.id IS NULL AND v_source_line.amount_cents > 0 THEN
    v_kind := 'credit_note';
    v_source_id := v_source_line.id;
  ELSIF v_is_chargeable AND v_source_line.id IS NULL THEN
    v_kind := 'session_charge';
    v_source_id := p_sessions_students_id;
  ELSIF v_is_chargeable AND v_source_credit.id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.invoice_items restoration
       JOIN public.invoices restoration_invoice ON restoration_invoice.id = restoration.invoice_id
       WHERE restoration.restores_credit_note_id = v_source_credit.id
         AND restoration.deleted_at IS NULL
         AND restoration_invoice.deleted_at IS NULL
         AND restoration_invoice.status IN ('draft', 'open', 'paid')
     ) THEN
    v_kind := 'restoration_charge';
    v_source_id := v_source_credit.id;
  ELSE
    UPDATE public.session_billing_adjustments
    SET
      status = 'superseded',
      completed_at = now(),
      last_error = 'Superseded because the current session obligation is already satisfied'
    WHERE sessions_students_id = p_sessions_students_id
      AND status IN ('pending', 'retryable')
      AND stripe_credit_note_command IS NULL;

    RETURN NULL;
  END IF;

  v_idempotency_key := concat(
    'session-billing:', p_sessions_students_id::text, ':', v_kind::text, ':', v_source_id::text
  );

  UPDATE public.session_billing_adjustments
  SET
    status = 'superseded',
    completed_at = now(),
    last_error = 'Superseded by a newer session billing obligation'
  WHERE sessions_students_id = p_sessions_students_id
    AND status IN ('pending', 'retryable')
      AND stripe_credit_note_command IS NULL
    AND idempotency_key <> v_idempotency_key;

  v_next_attempt_at := CASE
      WHEN v_kind = 'session_charge' THEN GREATEST(
        now(),
        COALESCE(
          (
            SELECT private.session_billing_cutoff_at(s.start_at)
            FROM public.sessions s
            JOIN public.sessions_students ss ON ss.session_id = s.id
            WHERE ss.id = p_sessions_students_id
          ),
          now()
        )
      )
      ELSE now()
    END;

  INSERT INTO public.session_billing_adjustments (
    sessions_students_id,
    kind,
    source_invoice_item_id,
    source_credit_note_id,
    depends_on_adjustment_id,
    amount_cents,
    currency,
    reason_category,
    reason_note,
    idempotency_key,
    created_by,
    next_attempt_at
  )
  VALUES (
    p_sessions_students_id,
    v_kind,
    CASE WHEN v_kind = 'credit_note' THEN v_source_line.id END,
    CASE WHEN v_kind = 'restoration_charge' THEN v_source_credit.id END,
    p_depends_on_adjustment_id,
    CASE
      WHEN v_kind = 'credit_note' THEN v_source_line.amount_cents + COALESCE((
        SELECT sum(fee.amount_cents)::integer
        FROM public.invoice_items fee
        WHERE fee.invoice_id = v_source_line.invoice_id
          AND fee.sessions_students_id = p_sessions_students_id
          AND fee.is_fee = true
          AND fee.deleted_at IS NULL
          AND v_source_line.line_kind = 'session_charge'
      ), 0)
      WHEN v_kind = 'restoration_charge' THEN v_source_line.amount_cents
      ELSE NULL
    END,
    CASE
      WHEN v_kind = 'credit_note' THEN COALESCE(
        (SELECT currency FROM public.invoices WHERE id = v_source_line.invoice_id),
        'AUD'
      )
      WHEN v_kind = 'restoration_charge' THEN v_source_credit.currency
      ELSE 'AUD'
    END,
    p_reason_category,
    NULLIF(trim(p_reason_note), ''),
    v_idempotency_key,
    p_created_by,
    v_next_attempt_at
  )
  ON CONFLICT (idempotency_key) DO UPDATE
  SET
    reason_note = COALESCE(EXCLUDED.reason_note, public.session_billing_adjustments.reason_note),
    depends_on_adjustment_id = COALESCE(
      EXCLUDED.depends_on_adjustment_id,
      public.session_billing_adjustments.depends_on_adjustment_id
    )
  RETURNING id INTO v_adjustment_id;

  -- Reopen the same obligation if it was superseded before any credit note
  -- could have been sent. Version 1 saves the immutable command before sending it.
  UPDATE public.session_billing_adjustments
  SET status = 'pending', attempt_count = 0, next_attempt_at = v_next_attempt_at,
    completed_at = NULL, last_error = NULL,
    depends_on_adjustment_id = p_depends_on_adjustment_id
  WHERE id = v_adjustment_id AND status = 'superseded'
    AND stripe_credit_note_command IS NULL
    AND (attempt_count = 0 OR kind <> 'credit_note' OR stripe_credit_note_request_version = 1);

  RETURN v_adjustment_id;
END;
$$;

CREATE OR REPLACE FUNCTION private.claim_session_billing_adjustments_matching(
  p_limit integer,
  p_adjustment_ids uuid[]
)
RETURNS SETOF public.session_billing_adjustments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.session_billing_adjustments
  SET
    status = 'retryable',
    next_attempt_at = now(),
    last_error = 'Recovered after the previous processing lease expired',
    updated_at = now()
  WHERE status = 'processing'
    AND updated_at < now() - interval '30 minutes'
    AND (p_adjustment_ids IS NULL OR id = ANY(p_adjustment_ids));

  RETURN QUERY
  WITH ready AS (
    SELECT adjustment.id
    FROM public.session_billing_adjustments adjustment
    LEFT JOIN public.session_billing_adjustments dependency
      ON dependency.id = adjustment.depends_on_adjustment_id
    LEFT JOIN public.session_billing_adjustments additional_dependency
      ON additional_dependency.id = adjustment.additional_dependency_id
    WHERE adjustment.status IN ('pending', 'retryable')
      AND adjustment.next_attempt_at <= now()
      AND adjustment.attempt_count < adjustment.max_attempts
      AND (p_adjustment_ids IS NULL OR adjustment.id = ANY(p_adjustment_ids))
      AND (
        adjustment.depends_on_adjustment_id IS NULL
        OR dependency.status IN ('succeeded', 'superseded')
      )
      AND (
        adjustment.additional_dependency_id IS NULL
        OR additional_dependency.status IN ('succeeded', 'superseded')
      )
    ORDER BY adjustment.created_at, adjustment.id
    FOR UPDATE OF adjustment SKIP LOCKED
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
  )
  UPDATE public.session_billing_adjustments adjustment
  SET
    status = 'processing',
    attempt_count = adjustment.attempt_count + 1,
    updated_at = now()
  FROM ready
  WHERE adjustment.id = ready.id
  RETURNING adjustment.*;
END;
$$;

CREATE OR REPLACE VIEW public.vadmin_reconciliation_session_billing_adjustments
WITH (security_invoker = true)
AS
SELECT
  adjustment.id AS adjustment_id,
  adjustment.sessions_students_id,
  ss.student_id,
  ss.session_id,
  s.start_at AS session_start_at,
  adjustment.kind,
  adjustment.status,
  adjustment.amount_cents,
  adjustment.currency,
  adjustment.reason_category,
  adjustment.reason_note,
  adjustment.attempt_count,
  adjustment.max_attempts,
  adjustment.next_attempt_at,
  adjustment.last_error,
  CASE
    WHEN adjustment.status = 'failed' THEN 'failed_adjustment'
    WHEN dependency.status = 'failed' OR additional_dependency.status = 'failed'
      THEN 'blocked_by_failed_dependency'
    WHEN adjustment.status = 'retryable' THEN 'retryable_adjustment'
    ELSE 'overdue_adjustment'
  END AS issue,
  adjustment.created_at,
  adjustment.updated_at
FROM public.session_billing_adjustments adjustment
JOIN public.sessions_students ss ON ss.id = adjustment.sessions_students_id
JOIN public.sessions s ON s.id = ss.session_id
LEFT JOIN public.session_billing_adjustments dependency
  ON dependency.id = adjustment.depends_on_adjustment_id
LEFT JOIN public.session_billing_adjustments additional_dependency
  ON additional_dependency.id = adjustment.additional_dependency_id
WHERE adjustment.status = 'failed'
  OR adjustment.status = 'retryable'
  OR (
    (dependency.status = 'failed' OR additional_dependency.status = 'failed')
    AND adjustment.status IN ('pending', 'processing')
  )
  OR (
    adjustment.status = 'pending'
    AND adjustment.next_attempt_at < now()
  )
  OR (
    adjustment.status = 'processing'
    AND adjustment.updated_at < now() - interval '30 minutes'
  );

CREATE OR REPLACE VIEW public.vadmin_reconciliation_uninvoiced_sessions
WITH (security_invoker = true)
AS
SELECT
  ss.id AS sessions_students_id,
  ss.student_id,
  ss.session_id,
  ss.planned_absence,
  ss.is_rescheduled,
  ss.is_credited,
  ss.was_trial,
  s.start_at AS session_start_at,
  s.end_at AS session_end_at,
  s.type AS session_type,
  s.billing_type,
  s.subject_id,
  sub.name AS subject_name,
  sub.long_name AS subject_long_name,
  TRIM(
    COALESCE(NULLIF(sub.long_name, ''), '') ||
    CASE
      WHEN sub.long_name IS NOT NULL AND sub.long_name != '' THEN ' ' ELSE ''
    END ||
    CASE
      WHEN s.start_at IS NOT NULL THEN
        TO_CHAR(s.start_at AT TIME ZONE 'Australia/Adelaide', 'HH12:MI AM') || ' ' ||
        TO_CHAR(s.start_at AT TIME ZONE 'Australia/Adelaide', 'Dy FMDD Mon')
      ELSE ''
    END ||
    CASE
      WHEN s.type IS NOT NULL THEN ' ' || s.type::text
      ELSE ''
    END
  ) AS session_name,
  CASE
    WHEN s.class_id IS NOT NULL AND cs.id IS NULL THEN true
    ELSE false
  END AS is_extra,
  EXISTS (
    SELECT 1 FROM public.tutor_logs tl
    WHERE tl.session_id = s.id
  ) AS has_tutor_log,
  attendance.actual_attended,
  attendance.actual_was_trial,
  st.first_name AS student_first_name,
  st.last_name AS student_last_name,
  st.email AS student_email,
  st.phone AS student_phone,
  ss.created_at,
  ss.updated_at
FROM public.sessions_students ss
JOIN public.sessions s ON s.id = ss.session_id
LEFT JOIN public.subjects sub ON sub.id = s.subject_id
LEFT JOIN public.students st ON st.id = ss.student_id
LEFT JOIN public.classes_students cs ON cs.class_id = s.class_id
  AND cs.student_id = ss.student_id
  AND (cs.unenrolled_at IS NULL OR cs.unenrolled_at > s.start_at)
LEFT JOIN LATERAL (
  SELECT bool_or(tlsa.attended) AS actual_attended,
    bool_or(tlsa.was_trial) AS actual_was_trial
  FROM public.tutor_logs tl
  JOIN public.tutor_logs_student_attendance tlsa ON tlsa.tutor_log_id = tl.id
  WHERE tl.session_id = s.id AND tlsa.student_id = ss.student_id
) attendance ON true
WHERE
  s.start_at < NOW()
  AND s.billing_type IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.invoice_items ii
    INNER JOIN public.invoices inv ON inv.id = ii.invoice_id
    WHERE ii.sessions_students_id = ss.id
      AND ii.deleted_at IS NULL
      AND inv.deleted_at IS NULL
  )
  AND public.session_billing_obligation_is_chargeable(
    s.status = 'ACTIVE' AND s.calendar_tombstone_until IS NULL,
    s.billing_type, ss.was_trial,
    COALESCE(attendance.actual_was_trial, false),
    COALESCE(attendance.actual_attended, false), ss.planned_absence,
    public.derive_session_absence_billing_treatment(
      ss.planned_absence, ss.is_credited, ss.is_rescheduled, ss.absence_billing_treatment
    )
  )
  -- Billing-single rejects these assignments; their existing adjustment is the
  -- actionable financial-reconciliation item, not another Invoice button.
  AND NOT EXISTS (
    SELECT 1 FROM public.session_billing_adjustments adjustment
    WHERE adjustment.sessions_students_id = ss.id
      AND adjustment.status IN ('pending', 'processing', 'retryable', 'failed')
  );

REVOKE ALL ON public.vadmin_reconciliation_uninvoiced_sessions FROM PUBLIC, anon;
GRANT SELECT ON public.vadmin_reconciliation_uninvoiced_sessions TO authenticated, service_role;
COMMENT ON VIEW public.vadmin_reconciliation_uninvoiced_sessions IS
  'Admin reconciliation: past chargeable assignments using the billing policy, excluding assignments controlled by unresolved adjustments. Caller RLS applies.';

CREATE OR REPLACE VIEW public.vadmin_reconciliation_void_invoice_sessions
WITH (security_invoker = true)
AS
SELECT
  ss.id AS sessions_students_id,
  ss.student_id,
  ss.session_id,
  ss.planned_absence,
  ss.is_rescheduled,
  ss.is_credited,
  ss.was_trial,
  s.start_at AS session_start_at,
  s.end_at AS session_end_at,
  s.type AS session_type,
  s.billing_type,
  s.subject_id,
  sub.name AS subject_name,
  sub.long_name AS subject_long_name,
  TRIM(
    COALESCE(NULLIF(sub.long_name, ''), '') ||
    CASE
      WHEN sub.long_name IS NOT NULL AND sub.long_name != '' THEN ' ' ELSE ''
    END ||
    CASE
      WHEN s.start_at IS NOT NULL THEN
        TO_CHAR(s.start_at AT TIME ZONE 'Australia/Adelaide', 'HH12:MI AM') || ' ' ||
        TO_CHAR(s.start_at AT TIME ZONE 'Australia/Adelaide', 'Dy FMDD Mon')
      ELSE ''
    END ||
    CASE
      WHEN s.type IS NOT NULL THEN ' ' || s.type::text
      ELSE ''
    END
  ) AS session_name,
  s.short_name AS session_short_name,
  CASE
    WHEN s.class_id IS NOT NULL AND cs.id IS NULL THEN true
    ELSE false
  END AS is_extra,
  EXISTS (
    SELECT 1 FROM public.tutor_logs tl
    WHERE tl.session_id = s.id
  ) AS has_tutor_log,
  attendance.actual_attended,
  attendance.actual_was_trial,
  st.first_name AS student_first_name,
  st.last_name AS student_last_name,
  st.email AS student_email,
  st.phone AS student_phone,
  inv.id AS void_invoice_id,
  inv.invoice_date AS void_invoice_date,
  inv.stripe_invoice_id AS void_stripe_invoice_id,
  inv.stripe_invoice_number AS void_stripe_invoice_number,
  inv.voided_at AS void_invoice_voided_at,
  ss.created_at,
  ss.updated_at
FROM public.sessions_students ss
JOIN public.sessions s ON s.id = ss.session_id
LEFT JOIN public.subjects sub ON sub.id = s.subject_id
LEFT JOIN public.students st ON st.id = ss.student_id
LEFT JOIN public.classes_students cs ON cs.class_id = s.class_id
  AND cs.student_id = ss.student_id
  AND (cs.unenrolled_at IS NULL OR cs.unenrolled_at > s.start_at)
INNER JOIN LATERAL (
  SELECT inv_inner.*
  FROM public.invoice_items ii
  INNER JOIN public.invoices inv_inner ON inv_inner.id = ii.invoice_id
  WHERE ii.sessions_students_id = ss.id
    AND ii.deleted_at IS NULL
    AND inv_inner.deleted_at IS NULL
    AND inv_inner.status = 'void'
  ORDER BY inv_inner.voided_at DESC NULLS LAST, inv_inner.invoice_date DESC NULLS LAST, inv_inner.updated_at DESC
  LIMIT 1
) inv ON true
LEFT JOIN LATERAL (
  SELECT bool_or(tlsa.attended) AS actual_attended,
    bool_or(tlsa.was_trial) AS actual_was_trial
  FROM public.tutor_logs tl
  JOIN public.tutor_logs_student_attendance tlsa ON tlsa.tutor_log_id = tl.id
  WHERE tl.session_id = s.id AND tlsa.student_id = ss.student_id
) attendance ON true
WHERE
  s.start_at < NOW()
  AND s.billing_type IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.invoice_items ii2
    INNER JOIN public.invoices inv2 ON inv2.id = ii2.invoice_id
    WHERE ii2.sessions_students_id = ss.id
      AND ii2.deleted_at IS NULL
      AND inv2.deleted_at IS NULL
      AND inv2.status IS DISTINCT FROM 'void'
  )
  AND public.session_billing_obligation_is_chargeable(
    s.status = 'ACTIVE' AND s.calendar_tombstone_until IS NULL,
    s.billing_type, ss.was_trial,
    COALESCE(attendance.actual_was_trial, false),
    COALESCE(attendance.actual_attended, false), ss.planned_absence,
    public.derive_session_absence_billing_treatment(
      ss.planned_absence, ss.is_credited, ss.is_rescheduled, ss.absence_billing_treatment
    )
  )
  -- Billing-single rejects these assignments; their existing adjustment is the
  -- actionable financial-reconciliation item, not another Invoice button.
  AND NOT EXISTS (
    SELECT 1 FROM public.session_billing_adjustments adjustment
    WHERE adjustment.sessions_students_id = ss.id
      AND adjustment.status IN ('pending', 'processing', 'retryable', 'failed')
  );

REVOKE ALL ON public.vadmin_reconciliation_void_invoice_sessions FROM PUBLIC, anon;
GRANT SELECT ON public.vadmin_reconciliation_void_invoice_sessions TO authenticated, service_role;
COMMENT ON VIEW public.vadmin_reconciliation_void_invoice_sessions IS
  'Admin reconciliation: past chargeable assignments using the billing policy, excluding assignments controlled by unresolved adjustments. Caller RLS applies.';


CREATE OR REPLACE FUNCTION public.capture_session_student_domain_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  workflow text := NULLIF(current_setting('app.absence_lifecycle_operation', true), '');
  assignment_source text := NULLIF(current_setting('app.sessions_student_assignment_source', true), '');
  session_id_value uuid := COALESCE(NEW.session_id, OLD.session_id);
  student_id_value uuid := COALESCE(NEW.student_id, OLD.student_id);
  actor_id uuid := public.current_staff_id();
  replacement_assignment_id uuid;
  replacement_session_id uuid;
  entities jsonb;
  payload jsonb;
  session_row record;
BEGIN
  SELECT session.start_at, session.type::text AS type, session.status,
    session.class_id, session.long_name, session.short_name
  INTO session_row
  FROM public.sessions AS session
  WHERE session.id = session_id_value;

  payload := jsonb_build_object(
    'assignment_source', assignment_source,
    'absence_billing_context', CASE WHEN TG_OP = 'UPDATE' THEN private.absence_activity_billing_context(NEW.id) ELSE NULL END,
    'session', jsonb_build_object(
      'type', session_row.type,
      'status', session_row.status,
      'start_at', session_row.start_at
    )
  );
  entities := jsonb_build_array(
    public.domain_event_entity('session', session_id_value, 'subject'),
    public.domain_event_entity('student', student_id_value, 'related')
  );

  IF TG_OP = 'INSERT' THEN
    IF workflow IS NULL
      AND assignment_source IS DISTINCT FROM 'class_student_sync'
      AND current_setting('app.class_schedule_apply', true) IS DISTINCT FROM 'true' THEN
      PERFORM public.record_domain_event(
        'session.student_added', 'session', session_id_value, entities, payload,
        COALESCE(NEW.created_at, now()), actor_id, NULL,
        'session-student:' || NEW.id::text || ':added'
      );
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF workflow IS NULL
      AND assignment_source IS DISTINCT FROM 'class_student_sync'
      AND EXISTS (SELECT 1 FROM public.sessions WHERE id = session_id_value)
      AND EXISTS (SELECT 1 FROM public.students WHERE id = student_id_value) THEN
      PERFORM public.record_domain_event(
        'session.student_removed', 'session', session_id_value, entities, payload,
        now(), actor_id, NULL, 'session-student:' || OLD.id::text || ':removed'
      );
    END IF;
    RETURN OLD;
  END IF;

  IF COALESCE(OLD.is_rescheduled, false) IS DISTINCT FROM
     COALESCE(NEW.is_rescheduled, false)
     OR OLD.rescheduled_sessions_students_id IS DISTINCT FROM NEW.rescheduled_sessions_students_id THEN
    replacement_assignment_id := COALESCE(
      NEW.rescheduled_sessions_students_id,
      OLD.rescheduled_sessions_students_id
    );
    SELECT assignment.session_id
    INTO replacement_session_id
    FROM public.sessions_students AS assignment
    WHERE assignment.id = replacement_assignment_id;

    entities := jsonb_build_array(
      public.domain_event_entity('session', session_id_value, 'session_from'),
      public.domain_event_entity('session', replacement_session_id, 'session_to'),
      public.domain_event_entity('student', student_id_value, 'related')
    );
    PERFORM public.record_domain_event(
      CASE WHEN NEW.is_rescheduled
        THEN 'session.student_rescheduled'
        ELSE 'session.student_reschedule_reversed'
      END,
      'session', session_id_value, entities,
      payload || jsonb_build_object(
        'rescheduled_session_student_id', replacement_assignment_id
      ),
      now(), actor_id
    );
  ELSIF COALESCE(OLD.is_credited, false) IS DISTINCT FROM
        COALESCE(NEW.is_credited, false) THEN
    PERFORM public.record_domain_event(
      CASE WHEN NEW.is_credited
        THEN 'session.student_credited'
        ELSE 'session.student_credit_reversed'
      END,
      'session', session_id_value, entities,
      payload || jsonb_build_object('credited', NEW.is_credited),
      now(), COALESCE(NEW.credited_by, actor_id),
      p_dispatch_automations => workflow IS DISTINCT FROM 'student_absence_history'
    );
  ELSIF COALESCE(OLD.planned_absence, false) IS DISTINCT FROM
        COALESCE(NEW.planned_absence, false) THEN
    PERFORM public.record_domain_event(
      CASE WHEN NEW.planned_absence
        THEN 'session.student_absence_recorded'
        ELSE 'session.student_absence_cleared'
      END,
      'session', session_id_value, entities,
      payload || jsonb_build_object('planned_absence', NEW.planned_absence),
      now(), COALESCE(NEW.planned_absence_logged_by, actor_id)
    );
  END IF;

  RETURN NEW;
END;
$function$;


CREATE FUNCTION public.save_student_absence_decisions(
  operations jsonb,
  logged_by_staff_id uuid,
  reason_category text,
  reason_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  actor_user_id uuid;
  operation jsonb;
  original public.sessions_students%ROWTYPE;
  source_session public.sessions%ROWTYPE;
  target_session public.sessions%ROWTYPE;
  old_replacement public.sessions_students%ROWTYPE;
  target_session_id uuid;
  replacement_id uuid;
  previous_treatment text;
  selected_treatment text;
  decision_mode text;
  operation_reason text;
  old_actor text := current_setting('request.jwt.claim.sub', true);
  old_workflow text := current_setting('app.absence_lifecycle_operation', true);
  original_adjustment_id uuid;
  adjustment_id uuid;
  adjustment_kind public.session_billing_adjustment_kind;
  previous_replacement_credit_id uuid;
  decision_ids uuid[];
  result_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF jsonb_typeof(operations) IS DISTINCT FROM 'array'
     OR jsonb_array_length(operations) NOT BETWEEN 1 AND 100
     OR reason_category IS NULL OR reason_category NOT IN ('approved_absence', 'extended_absence', 'admin_discretion') THEN
    RAISE EXCEPTION 'Invalid absence decisions' USING ERRCODE = '22023';
  END IF;
  SELECT staff.user_id INTO actor_user_id
  FROM public.staff AS staff
  WHERE staff.id = logged_by_staff_id AND staff.role = 'ADMINSTAFF' AND staff.status = 'ACTIVE';
  IF actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(DISTINCT row->>'student_id') FROM jsonb_array_elements(operations) row) <> 1
     OR (SELECT count(DISTINCT row->>'original_sessions_students_id') FROM jsonb_array_elements(operations) row)
        <> jsonb_array_length(operations) THEN
    RAISE EXCEPTION 'Submit one decision per session for a single student' USING ERRCODE = '22023';
  END IF;

  -- Serialize batch edits for one student and use the same timetable lock
  -- order for all batches before reading session eligibility.
  PERFORM 1 FROM public.students
  WHERE id = (operations->0->>'student_id')::uuid AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student is unavailable' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.sessions s
  WHERE s.id IN (
    SELECT assignment.session_id FROM public.sessions_students assignment
    JOIN jsonb_array_elements(operations) row
      ON assignment.id = (row->>'original_sessions_students_id')::uuid
    UNION
    SELECT (row->>'target_session_id')::uuid FROM jsonb_array_elements(operations) row
  ) ORDER BY s.id FOR SHARE;

  PERFORM set_config('request.jwt.claim.sub', actor_user_id::text, true);
  PERFORM set_config('app.absence_lifecycle_operation', 'student_absence', true);

  FOR operation IN
    SELECT row FROM jsonb_array_elements(operations) row
    ORDER BY row->>'original_sessions_students_id'
  LOOP
    decision_mode := operation->>'mode';
    selected_treatment := operation->>'billing_treatment';
    target_session_id := (operation->>'target_session_id')::uuid;
    operation_reason := NULLIF(btrim(COALESCE(operation->>'reason_note', reason_note)), '');
    IF decision_mode IS NULL OR decision_mode NOT IN ('log', 'edit', 'clear')
       OR (decision_mode <> 'clear' AND (selected_treatment IS NULL OR selected_treatment NOT IN ('charge', 'credit')))
       OR (decision_mode = 'clear' AND target_session_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Invalid absence decision' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO original FROM public.sessions_students
    WHERE id = (operation->>'original_sessions_students_id')::uuid
      AND student_id = (operation->>'student_id')::uuid
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Session assignment was not found for this student' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO source_session FROM public.sessions WHERE id = original.session_id;
    IF source_session.status <> 'ACTIVE' OR source_session.deleted_at IS NOT NULL
       OR source_session.calendar_tombstone_until IS NOT NULL THEN
      RAISE EXCEPTION 'Original session is no longer eligible' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO old_replacement
    FROM public.sessions_students
    WHERE id = original.rescheduled_sessions_students_id AND student_id = original.student_id FOR UPDATE;
    IF original.rescheduled_sessions_students_id IS NOT NULL AND NOT FOUND THEN
      RAISE EXCEPTION 'The original replacement assignment could not be verified' USING ERRCODE = '22023';
    END IF;

    previous_treatment := CASE WHEN original.planned_absence THEN
      COALESCE(original.absence_billing_treatment, CASE WHEN original.is_credited OR original.is_rescheduled THEN 'credit' ELSE 'charge' END)
    END;

    IF (decision_mode = 'clear' AND NOT original.planned_absence)
       OR (decision_mode <> 'clear' AND original.planned_absence
         AND previous_treatment = selected_treatment
         AND old_replacement.session_id IS NOT DISTINCT FROM target_session_id) THEN
      result_ids := result_ids || ARRAY(
        SELECT adjustment.id FROM public.session_billing_adjustments adjustment
        WHERE adjustment.status IN ('pending', 'processing', 'retryable', 'failed')
          AND (adjustment.sessions_students_id IN (original.id, old_replacement.id)
            OR adjustment.id IN (
              SELECT value::uuid
              FROM public.domain_events event
              CROSS JOIN LATERAL jsonb_array_elements_text(event.payload->'billing_adjustment_ids')
              WHERE event.event_name = 'session.student_absence_billing_decided'
                AND event.subject_id = original.session_id
                AND event.payload->>'assignment_id' = original.id::text
            ))
        ORDER BY adjustment.id
      );
      CONTINUE;
    END IF;
    IF (decision_mode = 'log' AND original.planned_absence)
       OR (decision_mode <> 'log' AND NOT original.planned_absence)
       OR (operation ? 'expected_updated_at' AND original.updated_at IS DISTINCT FROM
          (operation->>'expected_updated_at')::timestamptz) THEN
      RAISE EXCEPTION 'Absence changed since it was opened. Reload and try again.' USING ERRCODE = '22023';
    END IF;
    IF ((decision_mode = 'edit' AND previous_treatment IS DISTINCT FROM selected_treatment)
        OR COALESCE((operation->>'policy_override')::boolean, false)) AND operation_reason IS NULL THEN
      RAISE EXCEPTION 'A reason is required for changing or overriding billing treatment' USING ERRCODE = '22023';
    END IF;

    PERFORM 1 FROM public.session_billing_adjustments
    WHERE sessions_students_id IN (original.id, old_replacement.id)
      AND status IN ('pending', 'processing', 'retryable')
    ORDER BY id FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM public.session_billing_adjustments
      WHERE sessions_students_id IN (original.id, old_replacement.id) AND status = 'processing'
    ) THEN
      RAISE EXCEPTION 'Billing is currently processing for this absence. Try again shortly.' USING ERRCODE = '22023';
    END IF;

    decision_ids := ARRAY[]::uuid[];
    replacement_id := NULL;
    previous_replacement_credit_id := NULL;
    IF target_session_id IS NOT NULL THEN
      SELECT * INTO target_session FROM public.sessions WHERE id = target_session_id;
      IF NOT FOUND OR target_session.id = source_session.id THEN
        RAISE EXCEPTION 'Choose a different replacement session' USING ERRCODE = '22023';
      END IF;
      IF target_session.type <> 'HOMEWORK_HELP' AND selected_treatment <> 'credit' THEN
        RAISE EXCEPTION 'A regular replacement must waive the original charge' USING ERRCODE = '22023';
      END IF;
      IF target_session.type <> 'HOMEWORK_HELP'
         AND old_replacement.session_id IS DISTINCT FROM target_session_id
         AND EXISTS (
           SELECT 1 FROM public.domain_events event
           CROSS JOIN LATERAL jsonb_array_elements_text(event.payload->'billing_adjustment_ids') AS adjustment_id(value)
           JOIN public.session_billing_adjustments adjustment ON adjustment.id = adjustment_id.value::uuid
           WHERE event.event_name = 'session.student_absence_billing_decided'
             AND event.subject_id = original.session_id
             AND event.payload->>'assignment_id' = original.id::text
             AND adjustment.kind = 'credit_note'
             AND adjustment.status IN ('pending', 'processing', 'retryable', 'failed')
             AND adjustment.sessions_students_id <> original.id
             AND adjustment.sessions_students_id IS DISTINCT FROM old_replacement.id
         ) THEN
        RAISE EXCEPTION 'A previous replacement credit must settle before booking another paid replacement' USING ERRCODE = '22023';
      END IF;
      IF old_replacement.session_id IS NOT DISTINCT FROM target_session_id THEN
        replacement_id := old_replacement.id;
      ELSE
        IF target_session.start_at IS NULL OR target_session.start_at <= now()
           OR target_session.status <> 'ACTIVE'
           OR target_session.calendar_tombstone_until IS NOT NULL OR target_session.deleted_at IS NOT NULL
           OR NOT (CASE WHEN target_session.type = 'HOMEWORK_HELP' THEN target_session.billing_type IS NULL
             ELSE target_session.type <> 'TRIAL_SESSION' AND target_session.billing_type IS NOT NULL
               AND target_session.class_id IS NOT NULL
               AND target_session.class_id IS DISTINCT FROM source_session.class_id
               AND COALESCE(target_session.subject_id, (SELECT c.subject_id FROM public.classes c WHERE c.id = target_session.class_id))
                 = COALESCE(source_session.subject_id, (SELECT c.subject_id FROM public.classes c WHERE c.id = source_session.class_id))
             END IS TRUE) THEN
          RAISE EXCEPTION 'Replacement session is no longer eligible' USING ERRCODE = '22023';
        END IF;
        INSERT INTO public.sessions_students (session_id, student_id, created_by)
        VALUES (target_session_id, original.student_id, logged_by_staff_id)
        ON CONFLICT (session_id, student_id) DO NOTHING RETURNING id INTO replacement_id;
        IF replacement_id IS NULL THEN
          RAISE EXCEPTION 'Student already has an assignment for that replacement' USING ERRCODE = '22023';
        END IF;
      END IF;
    END IF;

    UPDATE public.sessions_students SET
      planned_absence = decision_mode <> 'clear',
      planned_absence_logged_at = CASE WHEN decision_mode <> 'clear' THEN COALESCE(original.planned_absence_logged_at, now()) END,
      planned_absence_logged_by = CASE WHEN decision_mode <> 'clear' THEN COALESCE(original.planned_absence_logged_by, logged_by_staff_id) END,
      is_rescheduled = replacement_id IS NOT NULL,
      rescheduled_sessions_students_id = replacement_id,
      rescheduled_at = CASE WHEN replacement_id IS NOT NULL THEN
        CASE WHEN replacement_id = old_replacement.id THEN original.rescheduled_at ELSE now() END END,
      is_credited = decision_mode <> 'clear' AND replacement_id IS NULL AND selected_treatment = 'credit',
      credited_by = CASE WHEN decision_mode <> 'clear' AND replacement_id IS NULL AND selected_treatment = 'credit' THEN logged_by_staff_id END,
      credited_at = CASE WHEN decision_mode <> 'clear' AND replacement_id IS NULL AND selected_treatment = 'credit' THEN COALESCE(original.credited_at, now()) END,
      absence_billing_treatment = CASE WHEN decision_mode <> 'clear' THEN selected_treatment END
    WHERE id = original.id;

    IF old_replacement.id IS NOT NULL AND old_replacement.id IS DISTINCT FROM replacement_id THEN
      -- Retain rows with attendance or financial history. The usual
      -- attendance override still protects a replacement actually attended.
      IF old_replacement.planned_absence OR EXISTS (
        SELECT 1 FROM public.invoice_items WHERE sessions_students_id = old_replacement.id
        UNION ALL SELECT 1 FROM public.session_billing_adjustments WHERE sessions_students_id = old_replacement.id
        UNION ALL SELECT 1 FROM public.tutor_logs tl
          JOIN public.tutor_logs_student_attendance attendance ON attendance.tutor_log_id = tl.id
          WHERE tl.session_id = old_replacement.session_id AND attendance.student_id = old_replacement.student_id
      ) THEN
        IF NOT old_replacement.planned_absence AND NOT EXISTS (
          SELECT 1 FROM public.tutor_logs tl
          JOIN public.tutor_logs_student_attendance attendance ON attendance.tutor_log_id = tl.id
          WHERE tl.session_id = old_replacement.session_id
            AND attendance.student_id = old_replacement.student_id AND attendance.attended
        ) THEN
          PERFORM set_config('app.absence_lifecycle_operation', 'student_absence_history', true);
          UPDATE public.sessions_students SET planned_absence = true,
            planned_absence_logged_by = logged_by_staff_id, is_credited = true,
            credited_by = logged_by_staff_id, absence_billing_treatment = 'credit'
          WHERE id = old_replacement.id;
          PERFORM set_config('app.absence_lifecycle_operation', 'student_absence', true);
          adjustment_id := public.enqueue_session_billing_adjustment(
            old_replacement.id, logged_by_staff_id, 'treatment_change', operation_reason);
          IF adjustment_id IS NOT NULL THEN
            decision_ids := array_append(decision_ids, adjustment_id);
            SELECT id INTO previous_replacement_credit_id FROM public.session_billing_adjustments
            WHERE id = adjustment_id AND kind = 'credit_note';
          END IF;
        END IF;
      ELSE
        DELETE FROM public.sessions_students WHERE id = old_replacement.id;
      END IF;
    END IF;

    original_adjustment_id := public.enqueue_session_billing_adjustment(
      original.id, logged_by_staff_id, CASE WHEN decision_mode = 'log' THEN reason_category ELSE 'treatment_change' END, operation_reason);
    IF original_adjustment_id IS NOT NULL THEN
      decision_ids := array_append(decision_ids, original_adjustment_id);
    END IF;
    IF replacement_id IS NOT NULL AND old_replacement.id IS DISTINCT FROM replacement_id THEN
      SELECT kind INTO adjustment_kind FROM public.session_billing_adjustments WHERE id = original_adjustment_id;
      adjustment_id := public.enqueue_session_billing_adjustment(
        replacement_id, logged_by_staff_id, reason_category, operation_reason,
        CASE WHEN adjustment_kind = 'credit_note' THEN original_adjustment_id ELSE previous_replacement_credit_id END);
      IF adjustment_id IS NOT NULL THEN
        decision_ids := array_append(decision_ids, adjustment_id);
        IF adjustment_kind = 'credit_note' AND previous_replacement_credit_id IS NOT NULL THEN
          UPDATE public.session_billing_adjustments
          SET additional_dependency_id = previous_replacement_credit_id
          WHERE id = adjustment_id;
        END IF;
      END IF;
    END IF;

    PERFORM public.record_domain_event('session.student_absence_billing_decided', 'session', original.session_id,
      jsonb_build_array(public.domain_event_entity('student', original.student_id, 'related')),
      jsonb_build_object('assignment_id', original.id, 'previous_treatment', previous_treatment,
        'treatment', CASE WHEN decision_mode <> 'clear' THEN selected_treatment END,
        'reason_category', reason_category, 'reason', operation_reason, 'replacement_session_id', target_session_id,
        'billing_adjustment_ids', decision_ids),
      now(), logged_by_staff_id, p_dispatch_automations => false);
    result_ids := result_ids || decision_ids;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', COALESCE(old_actor, ''), true);
  PERFORM set_config('app.absence_lifecycle_operation', COALESCE(old_workflow, ''), true);
  RETURN jsonb_build_object('success', true, 'billing_adjustment_ids', to_jsonb(ARRAY(SELECT DISTINCT unnest(result_ids))));
EXCEPTION WHEN invalid_parameter_value OR invalid_text_representation THEN
  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.save_student_absence_decisions(jsonb,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_student_absence_decisions(jsonb,uuid,text,text) TO service_role;

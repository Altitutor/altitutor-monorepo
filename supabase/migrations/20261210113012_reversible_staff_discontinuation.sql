CREATE TABLE private.student_discontinuation_undo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL UNIQUE REFERENCES public.students(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  previous_status text NOT NULL,
  previous_active_at timestamptz,
  previous_discontinued_at timestamptz,
  previous_discontinued_by uuid,
  change_at timestamptz NOT NULL,
  student_updated_at timestamptz NOT NULL,
  enrolments jsonb NOT NULL,
  restoring boolean NOT NULL DEFAULT false
);

ALTER TABLE private.student_discontinuation_undo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.student_discontinuation_undo FROM PUBLIC, anon, authenticated;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.discontinue_student(uuid,uuid)'::regprocedure);
  updated_definition text;
BEGIN
  updated_definition := replace(definition, '  v_student_status TEXT;', $patch$
  v_student_status TEXT;
  v_undo_id uuid;
  v_updated_at timestamptz;
  v_enrolments jsonb;
  v_previous_active_at timestamptz;
  v_previous_discontinued_at timestamptz;
  v_previous_discontinued_by uuid;
  v_had_open_onboarding boolean;$patch$);
  IF updated_definition = definition THEN RAISE EXCEPTION 'Discontinuation declarations changed'; END IF;
  definition := updated_definition;

  updated_definition := replace(definition, '  SELECT status INTO v_student_status', $patch$
  SELECT status, active_at, discontinued_at, discontinued_by
  INTO v_student_status, v_previous_active_at, v_previous_discontinued_at, v_previous_discontinued_by$patch$);
  IF updated_definition = definition THEN RAISE EXCEPTION 'Discontinuation row lock changed'; END IF;
  definition := updated_definition;

  updated_definition := replace(definition, '  UPDATE public.classes_students
  SET unenrolled_at = v_now', $patch$
  SELECT EXISTS (
    SELECT 1 FROM public.onboarding_journeys WHERE student_id = p_student_id AND closed_at IS NULL
  ) INTO v_had_open_onboarding;
  SELECT COALESCE(jsonb_agg(to_jsonb(enrolment)), '[]'::jsonb) INTO v_enrolments
  FROM (
    SELECT id, unenrolled_at, unenrolled_by
    FROM public.classes_students
    WHERE student_id = p_student_id AND (unenrolled_at IS NULL OR unenrolled_at > v_now)
    ORDER BY id FOR UPDATE
  ) enrolment;

  UPDATE public.classes_students
  SET unenrolled_at = v_now$patch$);
  IF updated_definition = definition THEN RAISE EXCEPTION 'Discontinuation enrolment write changed'; END IF;
  definition := updated_definition;

  updated_definition := replace(definition, $old$
  WHERE id = p_student_id;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Student discontinued successfully'
$old$, $patch$
  WHERE id = p_student_id
  RETURNING updated_at INTO v_updated_at;

  IF p_discontinued_by IS NOT NULL AND NOT v_had_open_onboarding THEN
    INSERT INTO private.student_discontinuation_undo (
      student_id, actor_id, previous_status, previous_active_at, previous_discontinued_at,
      previous_discontinued_by, change_at, student_updated_at, enrolments
    ) VALUES (
      p_student_id, p_discontinued_by, v_student_status, v_previous_active_at, v_previous_discontinued_at,
      v_previous_discontinued_by, v_now, v_updated_at, v_enrolments
    )
    ON CONFLICT (student_id) DO UPDATE SET
      id = gen_random_uuid(), actor_id = excluded.actor_id, previous_status = excluded.previous_status,
      previous_active_at = excluded.previous_active_at, previous_discontinued_at = excluded.previous_discontinued_at,
      previous_discontinued_by = excluded.previous_discontinued_by, change_at = excluded.change_at, student_updated_at = excluded.student_updated_at, enrolments = excluded.enrolments
    RETURNING id INTO v_undo_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Student discontinued successfully',
    'undo_id', v_undo_id
$patch$);
  IF updated_definition = definition THEN RAISE EXCEPTION 'Discontinuation completion changed'; END IF;
  EXECUTE updated_definition;
END;
$migration$;

CREATE FUNCTION public.undo_student_discontinuation(p_undo_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  receipt private.student_discontinuation_undo;
  student public.students;
  actor uuid := (SELECT public.current_staff_id());
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO receipt FROM private.student_discontinuation_undo WHERE id = p_undo_id AND actor_id = actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'This discontinuation can no longer be undone' USING ERRCODE = '22023'; END IF;

  SELECT * INTO student FROM public.students WHERE id = receipt.student_id FOR UPDATE;
  SELECT * INTO receipt FROM private.student_discontinuation_undo WHERE id = p_undo_id AND actor_id = actor FOR UPDATE;
  IF NOT FOUND OR receipt.change_at < statement_timestamp() - interval '10 minutes'
      OR student.deleted_at IS NOT NULL OR student.status IS DISTINCT FROM 'DISCONTINUED'
      OR student.updated_at IS DISTINCT FROM receipt.student_updated_at THEN
    RAISE EXCEPTION 'The student changed or the undo window expired' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.onboarding_journeys journey
    WHERE journey.student_id = receipt.student_id AND journey.closed_at >= receipt.change_at
  ) THEN
    RAISE EXCEPTION 'The onboarding journey has closed since this action' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.classes_students enrolment
  JOIN jsonb_to_recordset(receipt.enrolments) AS previous(id uuid) ON previous.id = enrolment.id
  ORDER BY enrolment.id FOR UPDATE OF enrolment;
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(receipt.enrolments) AS previous(id uuid)
    LEFT JOIN public.classes_students enrolment ON enrolment.id = previous.id
    LEFT JOIN public.classes class ON class.id = enrolment.class_id
    WHERE enrolment.student_id IS DISTINCT FROM receipt.student_id
      OR enrolment.unenrolled_at IS DISTINCT FROM receipt.change_at
      OR enrolment.unenrolled_by IS DISTINCT FROM actor
      OR class.deleted_at IS NOT NULL
      OR class.session_end_date >= (statement_timestamp() AT TIME ZONE class.schedule_timezone)::date
      OR EXISTS (
        SELECT 1 FROM public.sessions session
        WHERE session.class_id = class.id AND session.status = 'ACTIVE'
          AND session.deleted_at IS NULL AND session.calendar_tombstone_until IS NULL
          AND session.end_at > statement_timestamp()
      )
  ) THEN
    RAISE EXCEPTION 'A class enrolment changed after discontinuation' USING ERRCODE = '22023';
  END IF;

  UPDATE private.student_discontinuation_undo SET restoring = true WHERE id = p_undo_id;
  UPDATE public.students SET status = receipt.previous_status, updated_at = statement_timestamp()
  WHERE id = receipt.student_id;

  -- Lifecycle status triggers maintain normal edits. Restore the original
  -- reporting fields on the same locked row after the status transition.
  UPDATE public.students
  SET active_at = receipt.previous_active_at,
      discontinued_at = receipt.previous_discontinued_at,
      discontinued_by = receipt.previous_discontinued_by
  WHERE id = receipt.student_id;

  UPDATE public.classes_students enrolment
  SET unenrolled_at = previous.unenrolled_at, unenrolled_by = previous.unenrolled_by
  FROM jsonb_to_recordset(receipt.enrolments) AS previous(id uuid, unenrolled_at timestamptz, unenrolled_by uuid)
  WHERE enrolment.id = previous.id;

  DELETE FROM private.student_discontinuation_undo WHERE id = p_undo_id;
END;
$$;

REVOKE ALL ON FUNCTION public.undo_student_discontinuation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_student_discontinuation(uuid) TO authenticated;


-- A staff correction restores the relationship without firing ordinary
-- reactivation automations. The status writes still appear in the audit log.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.capture_core_domain_event()'::regprocedure);
  patched text;
BEGIN
  patched := replace(definition, $old$
      ELSIF old_row->>'status' = 'DISCONTINUED'
        AND new_row->>'status' IS DISTINCT FROM 'DISCONTINUED' THEN
$old$, $new$
      ELSIF old_row->>'status' = 'DISCONTINUED'
        AND new_row->>'status' IS DISTINCT FROM 'DISCONTINUED'
        AND NOT EXISTS (
          SELECT 1 FROM private.student_discontinuation_undo correction
          WHERE correction.student_id = capture.student_id AND correction.restoring
        ) THEN
$new$);
  IF patched = definition THEN RAISE EXCEPTION 'Student reactivation event trigger changed'; END IF;
  EXECUTE patched;
END;
$migration$;

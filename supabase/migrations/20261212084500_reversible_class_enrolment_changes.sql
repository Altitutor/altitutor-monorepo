CREATE FUNCTION private.class_undo_has_side_effects(p_assignments uuid[], p_now timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sessions_students a JOIN public.sessions s ON s.id = a.session_id
    WHERE a.id = ANY(p_assignments) AND (
      s.start_at IS NULL OR s.start_at <= p_now
      OR s.status <> 'ACTIVE' OR s.deleted_at IS NOT NULL OR s.calendar_tombstone_until IS NOT NULL
      OR a.planned_absence OR a.is_credited OR a.is_rescheduled OR a.was_trial
      OR a.rescheduled_sessions_students_id IS NOT NULL OR a.enrolment_absence_snapshot IS NOT NULL
      OR a.absence_billing_treatment IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.tutor_logs WHERE session_id = s.id)
      OR EXISTS (SELECT 1 FROM public.notifications n WHERE n.student_id = a.student_id
        AND n.app_scope = 'student_web' AND n.notification_type = 'STUDENT_SESSION_REMINDER'
        AND n.resolved_at IS NULL AND n.metadata->>'sessionId' = a.session_id::text)
      OR EXISTS (SELECT 1 FROM public.invoice_items i WHERE i.sessions_students_id = a.id
        OR (i.session_id = a.session_id AND i.student_id = a.student_id))
      OR EXISTS (SELECT 1 FROM public.invoice_session_reservations WHERE sessions_students_id = a.id)
      OR EXISTS (SELECT 1 FROM public.session_billing_adjustments WHERE sessions_students_id = a.id)
      OR EXISTS (SELECT 1 FROM public.billing_runner_logs WHERE sessions_students_id = a.id)
      OR EXISTS (SELECT 1 FROM public.sessions_students WHERE rescheduled_sessions_students_id = a.id)
      OR EXISTS (SELECT 1 FROM public.notes WHERE target_type = 'sessions_students' AND target_id = a.id)
    )
  );
$$;

CREATE FUNCTION private.class_enrolment_can_undo(p_enrolment public.classes_students, p_actor uuid, p_assignments uuid[], p_now timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_enrolment.enrolled_by = p_actor AND p_enrolment.unenrolled_at IS NULL
    AND p_enrolment.created_at >= p_now - interval '10 minutes'
    AND p_enrolment.updated_at IS NOT DISTINCT FROM p_enrolment.created_at
    AND EXISTS (SELECT 1 FROM public.students WHERE id = p_enrolment.student_id AND status = 'ACTIVE' AND deleted_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.classes WHERE id = p_enrolment.class_id AND deleted_at IS NULL)
    AND NOT private.class_undo_has_side_effects(p_assignments, p_now)
    AND NOT EXISTS (SELECT 1 FROM public.sessions_students WHERE id = ANY(p_assignments) AND created_at IS DISTINCT FROM p_enrolment.created_at)
    AND NOT EXISTS (SELECT 1 FROM public.notes WHERE target_type = 'classes_students' AND target_id = p_enrolment.id)
    AND NOT EXISTS (SELECT 1 FROM public.student_exit_request_enrolments WHERE classes_students_id = p_enrolment.id)
    AND NOT EXISTS (SELECT 1 FROM public.onboarding_journeys WHERE student_id = p_enrolment.student_id AND closed_at >= p_enrolment.created_at)
    AND NOT EXISTS (SELECT 1 FROM public.automation_rules WHERE enabled AND trigger_kind = 'EVENT'
      AND event_names && ARRAY['class.student_added','class.student_removed']);
$$;

CREATE FUNCTION public.can_undo_new_class_enrolment(p_enrolment_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT private.class_enrolment_can_undo(e, public.current_staff_id(), ARRAY(
      SELECT a.id FROM public.sessions_students a JOIN public.sessions s ON s.id = a.session_id
      WHERE a.student_id = e.student_id AND s.class_id = e.class_id
    ), statement_timestamp())
    FROM public.classes_students e WHERE e.id = p_enrolment_id AND (SELECT public.is_adminstaff_active())
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.undo_new_scheduled_class_enrolment(p_enrolment_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  enrolment public.classes_students;
  actor uuid := (SELECT public.current_staff_id());
  assignments uuid[];
  previous_source text := current_setting('app.sessions_student_assignment_source', true);
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO enrolment FROM public.classes_students WHERE id = p_enrolment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This enrolment can no longer be undone' USING ERRCODE = '22023'; END IF;
  -- Scheduling locks the class before the assignment trigger locks the student.
  -- A no-key class lock also lets another enrolment take its foreign-key lock.
  PERFORM 1 FROM public.classes WHERE id = enrolment.class_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.students WHERE id = enrolment.student_id FOR UPDATE;
  SELECT * INTO enrolment FROM public.classes_students WHERE id = p_enrolment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This enrolment can no longer be undone' USING ERRCODE = '22023'; END IF;

  SELECT coalesce(array_agg(a.id), ARRAY[]::uuid[]) INTO assignments FROM (
    SELECT a.id FROM public.sessions_students a JOIN public.sessions s ON s.id = a.session_id
    WHERE a.student_id = enrolment.student_id AND s.class_id = enrolment.class_id
    ORDER BY a.id FOR UPDATE OF a, s NOWAIT
  ) a;
  IF private.class_enrolment_can_undo(enrolment, actor, assignments, clock_timestamp()) IS NOT TRUE THEN
    RAISE EXCEPTION 'This enrolment changed or can no longer be undone' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('app.sessions_student_assignment_source', 'class_student_sync', true);
  DELETE FROM public.sessions_students WHERE id = ANY(assignments);
  DELETE FROM public.classes_students WHERE id = p_enrolment_id;
  UPDATE public.notifications SET resolved_at = statement_timestamp()
  WHERE student_id = enrolment.student_id AND app_scope = 'student_web'
    AND notification_type = 'STUDENT_CLASS_CHANGED' AND title = 'New class'
    AND metadata->>'classId' = enrolment.class_id::text
    AND created_at = enrolment.created_at AND resolved_at IS NULL;
  PERFORM set_config('app.sessions_student_assignment_source', coalesce(previous_source, ''), true);
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'A class session is being edited. Try Undo again.' USING ERRCODE = '55P03';
END;
$$;

CREATE TABLE private.class_end_undo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrolment_id uuid NOT NULL UNIQUE,
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  before_end public.classes_students NOT NULL,
  after_end public.classes_students,
  schedules jsonb NOT NULL,
  assignments jsonb NOT NULL
);
CREATE INDEX class_end_undo_actor_created_at ON private.class_end_undo (actor_id, created_at);
ALTER TABLE private.class_end_undo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.class_end_undo FROM PUBLIC, anon, authenticated;

-- Session edits can hold the session and wait for the student. Check for
-- conflicting session or assignment locks before running the enrolment command.
CREATE FUNCTION private.class_end_undo_schedule(p_enrolment public.classes_students, p_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id), '[]'::jsonb) INTO result
  FROM (
    SELECT s.id, s.start_at, s.end_at, s.room, s.updated_at, s.status, s.deleted_at, s.calendar_tombstone_until
    FROM public.sessions s
    WHERE s.class_id = p_enrolment.class_id AND s.start_at >= greatest(p_enrolment.enrolled_at, p_end)
      AND (p_enrolment.unenrolled_at IS NULL OR s.start_at < p_enrolment.unenrolled_at)
    ORDER BY s.id FOR UPDATE NOWAIT
  ) s;
  RETURN result;
END;
$$;

CREATE FUNCTION public.end_student_class_enrolment_with_undo(
  p_student_id uuid, p_class_id uuid, p_unenrolled_at timestamptz, p_reason jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  before_end public.classes_students;
  after_end public.classes_students;
  schedules jsonb;
  assignments jsonb;
  assignment_ids uuid[];
  adjustments uuid[];
  undo_id uuid;
  eligible boolean;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.classes WHERE id = p_class_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.students WHERE id = p_student_id FOR UPDATE;
  SELECT * INTO before_end FROM public.classes_students
  WHERE student_id = p_student_id AND class_id = p_class_id AND (unenrolled_at IS NULL OR unenrolled_at > now())
  ORDER BY enrolled_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Current or scheduled class enrolment not found'; END IF;

  schedules := private.class_end_undo_schedule(before_end, p_unenrolled_at);
  SELECT coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb), coalesce(array_agg(a.id), ARRAY[]::uuid[])
  INTO assignments, assignment_ids FROM (
    SELECT a.* FROM public.sessions_students a
    WHERE a.student_id = p_student_id
      AND a.session_id IN (SELECT (s->>'id')::uuid FROM jsonb_array_elements(schedules) s)
    ORDER BY a.id FOR UPDATE NOWAIT
  ) a;
  eligible := (before_end.unenrolled_at IS NULL OR p_unenrolled_at < before_end.unenrolled_at)
    AND EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id AND status = 'ACTIVE' AND deleted_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.classes WHERE id = p_class_id AND status = 'ACTIVE' AND deleted_at IS NULL)
    AND NOT private.class_undo_has_side_effects(assignment_ids, clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(schedules) s
      WHERE (s->>'start_at')::timestamptz <= clock_timestamp() OR s->>'status' <> 'ACTIVE'
        OR s->>'deleted_at' IS NOT NULL OR s->>'calendar_tombstone_until' IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.invoice_items WHERE student_id = p_student_id
      AND session_id IN (SELECT (s->>'id')::uuid FROM jsonb_array_elements(schedules) s))
    AND NOT EXISTS (SELECT 1 FROM public.onboarding_journeys WHERE student_id = p_student_id AND closed_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.student_exit_request_enrolments WHERE classes_students_id = before_end.id)
    AND NOT EXISTS (SELECT 1 FROM public.automation_rules WHERE enabled AND trigger_kind = 'EVENT'
      AND event_names && ARRAY['class.student_added','class.student_removed']);

  adjustments := public.end_student_class_enrolment(p_student_id, p_class_id, p_unenrolled_at, actor, p_reason);
  DELETE FROM private.class_end_undo WHERE enrolment_id = before_end.id
    OR (actor_id = actor AND created_at < clock_timestamp() - interval '10 minutes');
  IF eligible AND cardinality(adjustments) = 0 AND NOT EXISTS (
    SELECT 1 FROM public.sessions_students WHERE id = ANY(assignment_ids)
  ) THEN
    SELECT * INTO after_end FROM public.classes_students WHERE id = before_end.id;
    INSERT INTO private.class_end_undo (enrolment_id, actor_id, before_end, after_end, schedules, assignments)
    VALUES (before_end.id, actor, before_end, after_end, schedules, assignments) RETURNING id INTO undo_id;
  END IF;
  RETURN jsonb_build_object('adjustments', adjustments, 'undo_id', undo_id);
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'A class session is being edited. Try unenrolling again.' USING ERRCODE = '55P03';
END;
$$;

CREATE FUNCTION public.cancel_scheduled_class_enrolment_with_undo(p_student_id uuid, p_class_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  enrolment_id_to_cancel uuid;
  before_cancel public.classes_students;
  schedules jsonb;
  assignments jsonb;
  assignment_ids uuid[];
  undo_id uuid;
  eligible boolean;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.classes WHERE id = p_class_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.students WHERE id = p_student_id FOR UPDATE;
  enrolment_id_to_cancel := public.require_scheduled_class_enrolment(p_student_id, p_class_id);
  SELECT * INTO before_cancel FROM public.classes_students WHERE id = enrolment_id_to_cancel;
  schedules := private.class_end_undo_schedule(before_cancel, before_cancel.enrolled_at);
  SELECT coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb), coalesce(array_agg(a.id), ARRAY[]::uuid[])
  INTO assignments, assignment_ids FROM (
    SELECT a.* FROM public.sessions_students a JOIN public.sessions s ON s.id = a.session_id
    WHERE a.student_id = p_student_id AND s.class_id = p_class_id
    ORDER BY a.id FOR UPDATE OF a NOWAIT
  ) a;
  eligible := before_cancel.enrolled_at > clock_timestamp()
    AND NOT private.class_undo_has_side_effects(assignment_ids, clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(assignments) a
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(schedules) s WHERE s->>'id' = a->>'session_id'))
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(schedules) s
      WHERE s->>'status' <> 'ACTIVE' OR s->>'deleted_at' IS NOT NULL OR s->>'calendar_tombstone_until' IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.invoice_items WHERE student_id = p_student_id
      AND session_id IN (SELECT (s->>'id')::uuid FROM jsonb_array_elements(schedules) s))
    AND EXISTS (SELECT 1 FROM public.students WHERE id = p_student_id AND status = 'ACTIVE' AND deleted_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.classes WHERE id = p_class_id AND status = 'ACTIVE' AND deleted_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.notes WHERE target_type = 'classes_students' AND target_id = before_cancel.id)
    AND NOT EXISTS (SELECT 1 FROM public.onboarding_journeys WHERE student_id = p_student_id AND closed_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.student_exit_request_enrolments WHERE classes_students_id = before_cancel.id)
    AND NOT EXISTS (SELECT 1 FROM public.automation_rules WHERE enabled AND trigger_kind = 'EVENT'
      AND event_names && ARRAY['class.student_added','class.student_removed','session.student_removed']);

  PERFORM public.cancel_scheduled_class_enrolment(p_student_id, p_class_id, actor);
  DELETE FROM private.class_end_undo WHERE enrolment_id = before_cancel.id
    OR (actor_id = actor AND created_at < clock_timestamp() - interval '10 minutes');
  IF eligible THEN
    INSERT INTO private.class_end_undo (enrolment_id, actor_id, before_end, schedules, assignments)
    VALUES (before_cancel.id, actor, before_cancel, schedules, assignments) RETURNING id INTO undo_id;
  END IF;
  RETURN undo_id;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'A class session is being edited. Try cancelling the enrolment again.' USING ERRCODE = '55P03';
END;
$$;

CREATE FUNCTION public.undo_class_enrolment_end(p_undo_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  receipt private.class_end_undo;
  current_enrolment public.classes_students;
  snapshot public.classes_students;
  is_cancellation boolean;
  current_schedules jsonb;
  checked_at timestamptz;
  session_ids uuid[];
  previous_source text := current_setting('app.sessions_student_assignment_source', true);
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO receipt FROM private.class_end_undo WHERE id = p_undo_id AND actor_id = actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'This unenrolment can no longer be undone' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.classes WHERE id = (receipt.before_end).class_id AND status = 'ACTIVE' AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The class is no longer available' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.students WHERE id = (receipt.before_end).student_id AND deleted_at IS NULL AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The student is no longer active' USING ERRCODE = '22023'; END IF;
  SELECT * INTO current_enrolment FROM public.classes_students WHERE id = receipt.enrolment_id FOR UPDATE;
  SELECT * INTO receipt FROM private.class_end_undo WHERE id = p_undo_id AND actor_id = actor FOR UPDATE;
  snapshot := receipt.before_end;
  is_cancellation := (receipt.after_end).id IS NULL;
  current_schedules := private.class_end_undo_schedule(snapshot,
    coalesce((receipt.after_end).unenrolled_at, snapshot.enrolled_at));
  checked_at := clock_timestamp();
  IF receipt.id IS NULL OR receipt.created_at < checked_at - interval '10 minutes'
      OR (is_cancellation AND current_enrolment.id IS NOT NULL)
      OR (NOT is_cancellation AND current_enrolment IS DISTINCT FROM receipt.after_end)
      OR (is_cancellation AND snapshot.enrolled_at <= checked_at)
      OR EXISTS (SELECT 1 FROM public.student_exit_request_enrolments WHERE classes_students_id = snapshot.id)
      OR current_schedules IS DISTINCT FROM receipt.schedules
      OR EXISTS (SELECT 1 FROM public.onboarding_journeys WHERE student_id = snapshot.student_id
        AND (closed_at IS NULL OR closed_at >= receipt.created_at))
      OR EXISTS (SELECT 1 FROM public.automation_rules WHERE enabled AND trigger_kind = 'EVENT'
        AND (event_names && ARRAY['class.student_added','class.student_removed']
          OR (is_cancellation AND 'session.student_removed' = ANY(event_names)))) THEN
    RAISE EXCEPTION 'The enrolment or class changed after this action' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg((s->>'id')::uuid), ARRAY[]::uuid[]) INTO session_ids FROM jsonb_array_elements(receipt.schedules) s;
  IF EXISTS (SELECT 1 FROM public.sessions WHERE id = ANY(session_ids) AND start_at <= checked_at)
      OR EXISTS (SELECT 1 FROM public.tutor_logs WHERE session_id = ANY(session_ids))
      OR EXISTS (SELECT 1 FROM public.invoice_items WHERE student_id = snapshot.student_id AND session_id = ANY(session_ids))
      OR EXISTS (SELECT 1 FROM public.sessions_students WHERE student_id = snapshot.student_id AND session_id = ANY(session_ids))
      OR EXISTS (SELECT 1 FROM public.classes_students e WHERE e.id <> snapshot.id AND e.student_id = snapshot.student_id
        AND e.class_id = snapshot.class_id
        AND (e.unenrolled_at IS NULL OR e.unenrolled_at > coalesce(current_enrolment.unenrolled_at, snapshot.enrolled_at))
        AND (snapshot.unenrolled_at IS NULL OR e.enrolled_at < snapshot.unenrolled_at)) THEN
    RAISE EXCEPTION 'Attendance or enrolment changed after this action' USING ERRCODE = '22023';
  END IF;

  IF is_cancellation THEN
    INSERT INTO public.classes_students SELECT snapshot.*;
  ELSE
    -- Keep the original reason as audit history. The restore itself emits a class event.
    UPDATE public.classes_students SET unenrolled_at = snapshot.unenrolled_at,
      unenrolled_by = snapshot.unenrolled_by WHERE id = snapshot.id;
  END IF;
  -- The canonical enrolment triggers regenerate the range. Put back only the
  -- exact assignments present before this operation, including manual omissions.
  PERFORM set_config('app.sessions_student_assignment_source', 'class_student_sync', true);
  DELETE FROM public.sessions_students WHERE student_id = snapshot.student_id AND session_id = ANY(session_ids);
  INSERT INTO public.sessions_students SELECT * FROM jsonb_populate_recordset(NULL::public.sessions_students, receipt.assignments);
  PERFORM set_config('app.sessions_student_assignment_source', coalesce(previous_source, ''), true);
  DELETE FROM private.class_end_undo WHERE id = p_undo_id;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'A class session is being edited. Try Undo again.' USING ERRCODE = '55P03';
END;
$$;

REVOKE ALL ON FUNCTION private.class_undo_has_side_effects(uuid[], timestamptz),
  private.class_enrolment_can_undo(public.classes_students, uuid, uuid[], timestamptz),
  private.class_end_undo_schedule(public.classes_students, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_undo_new_class_enrolment(uuid),
  public.end_student_class_enrolment_with_undo(uuid, uuid, timestamptz, jsonb),
  public.cancel_scheduled_class_enrolment_with_undo(uuid, uuid),
  public.undo_class_enrolment_end(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_undo_new_class_enrolment(uuid),
  public.end_student_class_enrolment_with_undo(uuid, uuid, timestamptz, jsonb),
  public.cancel_scheduled_class_enrolment_with_undo(uuid, uuid),
  public.undo_class_enrolment_end(uuid) TO authenticated;

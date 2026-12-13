CREATE FUNCTION public.undo_new_scheduled_class_enrolment(p_enrolment_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  enrolment public.classes_students;
  actor uuid := (SELECT public.current_staff_id());
  assignments uuid[];
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO enrolment FROM public.classes_students WHERE id = p_enrolment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This enrolment can no longer be undone' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.students WHERE id = enrolment.student_id FOR UPDATE;
  SELECT * INTO enrolment FROM public.classes_students WHERE id = p_enrolment_id FOR UPDATE;
  IF NOT FOUND OR enrolment.enrolled_by IS DISTINCT FROM actor OR enrolment.created_at IS NULL
      OR enrolment.created_at < statement_timestamp() - interval '10 minutes'
      OR enrolment.updated_at IS DISTINCT FROM enrolment.created_at
      OR public.require_scheduled_class_enrolment(enrolment.student_id, enrolment.class_id) IS DISTINCT FROM p_enrolment_id THEN
    RAISE EXCEPTION 'This enrolment changed or can no longer be undone' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.onboarding_journeys journey
    WHERE journey.student_id = enrolment.student_id AND journey.closed_at >= enrolment.created_at
  ) THEN
    RAISE EXCEPTION 'The onboarding journey has closed since this enrolment' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(assignment.id) INTO assignments
  FROM (
    SELECT member.id
    FROM public.sessions_students member JOIN public.sessions session ON session.id = member.session_id
    WHERE member.student_id = enrolment.student_id AND session.class_id = enrolment.class_id
    ORDER BY member.id FOR UPDATE OF member
  ) assignment;

  IF EXISTS (
    SELECT 1 FROM public.invoice_session_reservations WHERE sessions_students_id = ANY(assignments)
  ) OR EXISTS (
    SELECT 1 FROM public.notes WHERE target_type = 'classes_students' AND target_id = p_enrolment_id
  ) THEN
    RAISE EXCEPTION 'This enrolment has a pending invoice or a note' USING ERRCODE = '22023';
  END IF;

  PERFORM public.cancel_scheduled_class_enrolment(enrolment.student_id, enrolment.class_id, actor);
END;
$$;

REVOKE ALL ON FUNCTION public.undo_new_scheduled_class_enrolment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_new_scheduled_class_enrolment(uuid) TO authenticated;

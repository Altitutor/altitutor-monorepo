CREATE TABLE private.student_subject_undo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  added boolean NOT NULL,
  subject_membership jsonb,
  manual_access jsonb,
  UNIQUE (student_id, subject_id)
);

ALTER TABLE private.student_subject_undo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.student_subject_undo FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.set_student_subject(p_student_id uuid, p_subject_id uuid, p_linked boolean)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  membership jsonb;
  access jsonb;
  receipt_id uuid;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.students WHERE id = p_student_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Student not found' USING ERRCODE = '22023'; END IF;

  IF p_linked THEN
    INSERT INTO public.students_online_access_manual AS grant_row (student_id, subject_id)
    VALUES (p_student_id, p_subject_id) ON CONFLICT (student_id, subject_id) DO NOTHING
    RETURNING to_jsonb(grant_row) INTO access;
    INSERT INTO public.students_subjects AS membership_row (student_id, subject_id)
    VALUES (p_student_id, p_subject_id) ON CONFLICT (student_id, subject_id) DO NOTHING
    RETURNING to_jsonb(membership_row) INTO membership;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.classes_students enrolment JOIN public.classes class ON class.id = enrolment.class_id
      WHERE enrolment.student_id = p_student_id AND class.subject_id = p_subject_id AND class.deleted_at IS NULL
        AND (enrolment.unenrolled_at IS NULL OR enrolment.unenrolled_at > statement_timestamp())
        AND (class.session_end_date IS NULL OR class.session_end_date >= (statement_timestamp() AT TIME ZONE class.schedule_timezone)::date)
    ) THEN
      RAISE EXCEPTION 'Unenrol the student from current classes for this subject first' USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.students_online_access_manual grant_row
    WHERE student_id = p_student_id AND subject_id = p_subject_id
    RETURNING to_jsonb(grant_row) INTO access;
    DELETE FROM public.students_subjects membership_row
    WHERE student_id = p_student_id AND subject_id = p_subject_id
    RETURNING to_jsonb(membership_row) INTO membership;
  END IF;

  IF membership IS NULL AND access IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (
    SELECT 1 FROM public.onboarding_journeys
    WHERE student_id = p_student_id AND closed_at >= transaction_timestamp()
  ) THEN
    DELETE FROM private.student_subject_undo WHERE student_id = p_student_id AND subject_id = p_subject_id;
    RETURN NULL;
  END IF;

  INSERT INTO private.student_subject_undo
    (actor_id, student_id, subject_id, added, subject_membership, manual_access)
  VALUES (actor, p_student_id, p_subject_id, p_linked, membership, access)
  ON CONFLICT (student_id, subject_id) DO UPDATE SET
    id = gen_random_uuid(), actor_id = excluded.actor_id, added = excluded.added,
    subject_membership = excluded.subject_membership, manual_access = excluded.manual_access,
    changed_at = excluded.changed_at
  RETURNING id INTO receipt_id;
  RETURN receipt_id;
END;
$$;

CREATE FUNCTION public.undo_student_subject(p_undo_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  receipt private.student_subject_undo;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO receipt FROM private.student_subject_undo WHERE id = p_undo_id AND actor_id = actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'This subject change can no longer be undone' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.students WHERE id = receipt.student_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Student not found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO receipt FROM private.student_subject_undo WHERE id = p_undo_id AND actor_id = actor FOR UPDATE;
  IF NOT FOUND OR receipt.changed_at < statement_timestamp() - interval '10 minutes' THEN
    RAISE EXCEPTION 'This subject change can no longer be undone' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.onboarding_journeys journey
    WHERE journey.student_id = receipt.student_id AND journey.closed_at >= receipt.changed_at
  ) THEN
    RAISE EXCEPTION 'The onboarding journey has closed since this action' USING ERRCODE = '22023';
  END IF;

  IF receipt.added THEN
    IF receipt.manual_access IS NOT NULL THEN
      DELETE FROM public.students_online_access_manual grant_row
      WHERE id = (receipt.manual_access->>'id')::uuid AND to_jsonb(grant_row) = receipt.manual_access;
      IF NOT FOUND THEN RAISE EXCEPTION 'Subject access changed after this action' USING ERRCODE = '22023'; END IF;
    END IF;

    IF receipt.subject_membership IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.classes_students enrolment JOIN public.classes class ON class.id = enrolment.class_id
        WHERE enrolment.student_id = receipt.student_id AND class.subject_id = receipt.subject_id AND class.deleted_at IS NULL
          AND (enrolment.unenrolled_at IS NULL OR enrolment.unenrolled_at > statement_timestamp())
          AND (class.session_end_date IS NULL OR class.session_end_date >= (statement_timestamp() AT TIME ZONE class.schedule_timezone)::date)
      ) THEN RAISE EXCEPTION 'The student is now enrolled in a class for this subject' USING ERRCODE = '22023'; END IF;
      DELETE FROM public.students_subjects membership_row
      WHERE id = (receipt.subject_membership->>'id')::uuid AND to_jsonb(membership_row) = receipt.subject_membership;
      IF NOT FOUND THEN RAISE EXCEPTION 'Subject membership changed after this action' USING ERRCODE = '22023'; END IF;
    END IF;
  ELSE
    IF receipt.manual_access IS NOT NULL THEN
      INSERT INTO public.students_online_access_manual
      SELECT * FROM jsonb_populate_record(NULL::public.students_online_access_manual, receipt.manual_access);
    END IF;
    IF receipt.subject_membership IS NOT NULL THEN
      INSERT INTO public.students_subjects
      SELECT * FROM jsonb_populate_record(NULL::public.students_subjects, receipt.subject_membership);
    END IF;
  END IF;

  DELETE FROM private.student_subject_undo WHERE id = p_undo_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_student_subject(uuid, uuid, boolean), public.undo_student_subject(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_student_subject(uuid, uuid, boolean), public.undo_student_subject(uuid) TO authenticated;

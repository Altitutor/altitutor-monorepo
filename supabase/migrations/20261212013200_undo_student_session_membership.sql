CREATE TABLE private.student_session_undo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  added boolean NOT NULL,
  membership jsonb NOT NULL,
  UNIQUE (student_id, session_id)
);
ALTER TABLE private.student_session_undo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.student_session_undo FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.student_session_membership_can_undo(
  p_session public.sessions, p_membership public.sessions_students
) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_session.start_at > statement_timestamp()
    AND p_session.status = 'ACTIVE'
    AND p_session.deleted_at IS NULL
    AND p_session.calendar_tombstone_until IS NULL
    AND p_session.class_id IS NULL
    AND p_session.type NOT IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW')
    AND NOT EXISTS (
      SELECT 1 FROM public.automation_rules rule
      WHERE rule.enabled AND rule.trigger_kind = 'EVENT'
        AND rule.event_names && ARRAY['session.student_added', 'session.student_removed']
        AND NOT EXISTS (
          -- A failing required session type condition excludes the rule.
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(rule.conditions->'all') = 'array'
              THEN rule.conditions->'all' ELSE '[]'::jsonb END
          ) required
          WHERE required->>'field' = 'session.type'
            AND (
              (required->>'operator' = 'equals' AND required->>'value' <> p_session.type::text)
              OR (required->>'operator' = 'in' AND jsonb_typeof(required->'value') = 'array'
                AND NOT (required->'value' ? p_session.type::text))
            )
        )
    )
    AND NOT p_membership.was_trial
    AND NOT p_membership.planned_absence
    AND NOT p_membership.is_credited
    AND NOT p_membership.is_rescheduled
    AND p_membership.enrolment_absence_snapshot IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.tutor_logs WHERE session_id = p_session.id)
    AND NOT EXISTS (SELECT 1 FROM public.invoice_session_reservations WHERE sessions_students_id = p_membership.id)
    AND NOT EXISTS (SELECT 1 FROM public.invoice_items WHERE sessions_students_id = p_membership.id)
    AND NOT EXISTS (SELECT 1 FROM public.session_billing_adjustments WHERE sessions_students_id = p_membership.id)
    AND NOT EXISTS (SELECT 1 FROM public.billing_runner_logs WHERE sessions_students_id = p_membership.id)
    AND NOT EXISTS (SELECT 1 FROM public.sessions_students WHERE rescheduled_sessions_students_id = p_membership.id)
    AND NOT EXISTS (SELECT 1 FROM public.notes WHERE target_type = 'sessions_students' AND target_id = p_membership.id);
$$;
REVOKE ALL ON FUNCTION private.student_session_membership_can_undo(public.sessions, public.sessions_students)
FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.expire_student_session_undo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    DELETE FROM private.student_session_undo WHERE session_id = OLD.session_id AND student_id = OLD.student_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    DELETE FROM private.student_session_undo WHERE session_id = NEW.session_id AND student_id = NEW.student_id;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.expire_student_session_undo() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER expire_student_session_undo AFTER INSERT OR UPDATE OR DELETE ON public.sessions_students
FOR EACH ROW EXECUTE FUNCTION private.expire_student_session_undo();

CREATE FUNCTION public.change_student_session_membership(p_session_id uuid, p_student_id uuid, p_add boolean)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  target public.sessions;
  member public.sessions_students;
  undoable boolean;
  receipt uuid;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  IF p_add IS NULL THEN RAISE EXCEPTION 'Choose whether to add or remove the student' USING ERRCODE = '22023'; END IF;
  SELECT * INTO STRICT target FROM public.sessions WHERE id = p_session_id FOR UPDATE;
  IF p_add THEN
    INSERT INTO public.sessions_students (session_id, student_id) VALUES (p_session_id, p_student_id)
    ON CONFLICT (session_id, student_id) DO NOTHING RETURNING * INTO member;
    IF NOT FOUND THEN RAISE EXCEPTION 'This student is already in this session.' USING ERRCODE = '23505'; END IF;
    undoable := private.student_session_membership_can_undo(target, member);
  ELSE
    SELECT * INTO member FROM public.sessions_students
    WHERE session_id = p_session_id AND student_id = p_student_id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    undoable := private.student_session_membership_can_undo(target, member);
    DELETE FROM public.sessions_students WHERE id = member.id;
  END IF;
  IF undoable IS NOT TRUE THEN RETURN NULL; END IF;
  INSERT INTO private.student_session_undo (actor_id, student_id, session_id, added, membership)
  VALUES (actor, p_student_id, p_session_id, p_add, to_jsonb(member)) RETURNING id INTO receipt;
  RETURN receipt;
END;
$$;

CREATE FUNCTION public.undo_student_session_membership(p_undo_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT public.current_staff_id());
  receipt private.student_session_undo;
  target public.sessions;
  member public.sessions_students;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) OR actor IS NULL THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO receipt FROM private.student_session_undo WHERE id = p_undo_id AND actor_id = actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'This session change can no longer be undone' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.students WHERE id = receipt.student_id FOR UPDATE;
  SELECT * INTO STRICT target FROM public.sessions WHERE id = receipt.session_id FOR UPDATE;
  PERFORM 1 FROM public.sessions_students WHERE session_id = receipt.session_id AND student_id = receipt.student_id FOR UPDATE;
  SELECT * INTO receipt FROM private.student_session_undo WHERE id = p_undo_id AND actor_id = actor FOR UPDATE;
  IF NOT FOUND OR receipt.changed_at < statement_timestamp() - interval '10 minutes' THEN
    RAISE EXCEPTION 'This session change can no longer be undone' USING ERRCODE = '22023';
  END IF;
  member := jsonb_populate_record(NULL::public.sessions_students, receipt.membership);
  IF private.student_session_membership_can_undo(target, member) IS NOT TRUE THEN
    RAISE EXCEPTION 'The session or its billing changed after this action' USING ERRCODE = '22023';
  END IF;
  IF receipt.added THEN
    DELETE FROM public.sessions_students current_member WHERE id = member.id AND to_jsonb(current_member) = receipt.membership;
    IF NOT FOUND THEN RAISE EXCEPTION 'The student assignment changed' USING ERRCODE = '22023'; END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.students WHERE id = receipt.student_id AND deleted_at IS NULL AND status = 'ACTIVE') THEN
      RAISE EXCEPTION 'The student is no longer active' USING ERRCODE = '22023';
    END IF;
    -- Eligible assignments have no external dependents. A new ID lets any
    -- later add/remove emit a new domain event instead of reusing the old key.
    member.id := gen_random_uuid();
    INSERT INTO public.sessions_students SELECT (member).*;
  END IF;
  DELETE FROM private.student_session_undo WHERE id = p_undo_id;
END;
$$;

REVOKE ALL ON FUNCTION public.change_student_session_membership(uuid, uuid, boolean), public.undo_student_session_membership(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_student_session_membership(uuid, uuid, boolean), public.undo_student_session_membership(uuid) TO authenticated;

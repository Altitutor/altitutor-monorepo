CREATE TABLE public.ucat_live_presence_incarnations (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('tutor', 'student')),
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('reserved', 'active', 'closed')),
  PRIMARY KEY (session_id, actor_user_id, actor_role)
);
ALTER TABLE public.ucat_live_presence_incarnations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_presence_incarnations FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_presence_command(
  p_actor_user_id uuid,
  p_session_id uuid,
  p_actor_role text,
  p_action text,
  p_revision integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_revision integer;
  current_state text;
  permitted boolean;
BEGIN
  IF p_actor_user_id IS NULL OR p_session_id IS NULL OR p_actor_role IS NULL OR p_actor_role NOT IN ('tutor', 'student')
     OR p_action IS NULL OR p_action NOT IN ('version', 'reserve', 'enter', 'refresh', 'leave') THEN
    RAISE EXCEPTION 'Invalid presence command' USING ERRCODE = '22023';
  END IF;
  IF p_action <> 'leave' THEN
    IF p_actor_role = 'tutor' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.sessions session
        JOIN public.subjects subject ON subject.id = session.subject_id
        JOIN public.sessions_staff assignment ON assignment.session_id = session.id
        JOIN public.staff tutor ON tutor.id = assignment.staff_id
        WHERE session.id = p_session_id AND session.status = 'ACTIVE'
          AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
          AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
          AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence
      ) INTO permitted;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.sessions session
        JOIN public.subjects subject ON subject.id = session.subject_id
        JOIN public.sessions_students assignment ON assignment.session_id = session.id
        JOIN public.students student ON student.id = assignment.student_id
        WHERE session.id = p_session_id AND session.status = 'ACTIVE'
          AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
          AND student.user_id = p_actor_user_id
      ) INTO permitted;
    END IF;
    IF NOT permitted THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  END IF;

  IF p_action = 'version' THEN
    SELECT revision INTO current_revision FROM public.ucat_live_presence_incarnations
      WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND actor_role = p_actor_role;
    RETURN jsonb_build_object('revision', COALESCE(current_revision, 0));
  END IF;
  IF p_revision IS NULL OR p_revision < 0 OR (p_action <> 'reserve' AND p_revision = 0) THEN
    RAISE EXCEPTION 'Invalid presence revision' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session_id::text || ':' || p_actor_user_id::text || ':' || p_actor_role, 0));
  SELECT revision, state INTO current_revision, current_state FROM public.ucat_live_presence_incarnations
    WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND actor_role = p_actor_role FOR UPDATE;
  current_revision := COALESCE(current_revision, 0);
  IF p_action = 'reserve' THEN
    IF current_revision <> p_revision OR current_revision = 2147483647 THEN RAISE EXCEPTION 'Presence changed' USING ERRCODE = 'PT409'; END IF;
    INSERT INTO public.ucat_live_presence_incarnations (session_id, actor_user_id, actor_role, revision, state)
      VALUES (p_session_id, p_actor_user_id, p_actor_role, current_revision + 1, 'reserved')
      ON CONFLICT (session_id, actor_user_id, actor_role) DO UPDATE
        SET revision = EXCLUDED.revision, state = 'reserved';
    IF p_actor_role = 'tutor' THEN PERFORM public.ucat_live_leave(p_actor_user_id, p_session_id);
    ELSE PERFORM public.ucat_live_student_leave(p_actor_user_id, p_session_id); END IF;
    RETURN jsonb_build_object('revision', current_revision + 1, 'active', false);
  END IF;

  IF current_revision <> p_revision OR current_state IS NULL OR current_state = 'closed' THEN
    IF p_action = 'leave' THEN RETURN jsonb_build_object('active', false); END IF;
    RAISE EXCEPTION 'Presence changed' USING ERRCODE = 'PT409';
  END IF;
  IF p_action = 'enter' OR p_action = 'refresh' THEN
    IF (p_action = 'enter' AND current_state <> 'reserved') OR (p_action = 'refresh' AND current_state <> 'active') THEN
      RAISE EXCEPTION 'Presence changed' USING ERRCODE = 'PT409';
    END IF;
    IF p_actor_role = 'tutor' THEN PERFORM public.ucat_live_join(p_actor_user_id, p_session_id);
    ELSE PERFORM public.ucat_live_student_join(p_actor_user_id, p_session_id); END IF;
    UPDATE public.ucat_live_presence_incarnations SET state = 'active'
      WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND actor_role = p_actor_role;
    RETURN jsonb_build_object('revision', current_revision, 'active', true);
  END IF;
  UPDATE public.ucat_live_presence_incarnations SET state = 'closed'
    WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND actor_role = p_actor_role;
  IF p_actor_role = 'tutor' THEN PERFORM public.ucat_live_leave(p_actor_user_id, p_session_id);
  ELSE PERFORM public.ucat_live_student_leave(p_actor_user_id, p_session_id); END IF;
  RETURN jsonb_build_object('active', false);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_presence_command(uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_presence_command(uuid, uuid, text, text, integer) TO service_role;

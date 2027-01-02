CREATE FUNCTION public.ucat_live_student_waiting_overview(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE actor_id uuid;
BEGIN
  SELECT student.id INTO actor_id
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_students assignment ON assignment.session_id = session.id
  JOIN public.students student ON student.id = assignment.student_id
  JOIN public.ucat_live_student_presence presence ON presence.session_id = session.id AND presence.student_id = student.id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
    AND student.user_id = p_actor_user_id AND presence.last_seen_at > now() - interval '35 seconds';
  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'start_at', session.start_at,
      'end_at', session.end_at,
      'name', COALESCE(delivery.name, session.long_name, session.short_name, 'UCAT session'),
      'online', COALESCE(delivery.online, false),
      'room', class.room,
      'tutors', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', concat_ws(' ', staff.first_name, staff.last_name)) ORDER BY staff.first_name, staff.last_name, staff.id)
        FROM public.sessions_staff assignment
        JOIN public.staff staff ON staff.id = assignment.staff_id
        WHERE assignment.session_id = session.id AND NOT assignment.planned_absence
          AND staff.role IN ('TUTOR', 'ADMINSTAFF') AND staff.status IN ('ACTIVE', 'TRIAL')
      ), '[]'::jsonb),
      'students', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', concat_ws(' ', peer.first_name, peer.last_name),
          'joined', COALESCE(presence.last_seen_at > now() - interval '35 seconds', false)
        ) ORDER BY peer.first_name, peer.last_name, peer.id)
        FROM public.sessions_students assignment
        JOIN public.students peer ON peer.id = assignment.student_id
        LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = assignment.session_id AND presence.student_id = peer.id
        WHERE assignment.session_id = session.id
          AND (peer.account_class = 'external' OR peer.id = actor_id)
      ), '[]'::jsonb)
    )
    FROM public.sessions session
    LEFT JOIN public.classes class ON class.id = session.class_id
    LEFT JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id
    WHERE session.id = p_session_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_waiting_overview(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_waiting_overview(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_call_status(p_actor_user_id uuid, p_session_id uuid, p_role text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  is_online boolean;
  participants jsonb := '[]'::jsonb;
BEGIN
  is_online := public.ucat_live_call_mode(p_actor_user_id, p_session_id, p_role);
  IF is_online THEN
    WITH visible_identities AS (
      SELECT identity.id, identity.person_id, identity.role
      FROM public.ucat_live_call_rooms room
      JOIN public.ucat_live_call_candidates candidate
        ON candidate.id = room.id AND candidate.cleanup_requested_at IS NULL
      JOIN public.ucat_live_call_identities identity
        ON identity.room_id = room.id AND identity.session_id = room.session_id
      WHERE room.session_id = p_session_id AND room.expires_at > now()
        AND identity.revoked_at IS NULL
    ), names AS (
      SELECT identity.id, concat_ws(' ', staff.first_name, staff.last_name) AS name
      FROM visible_identities identity
      JOIN public.staff staff ON staff.id = identity.person_id AND identity.role = 'tutor'
      JOIN public.sessions_staff assignment ON assignment.staff_id = staff.id AND assignment.session_id = p_session_id
      WHERE NOT assignment.planned_absence AND staff.role IN ('TUTOR', 'ADMINSTAFF')
        AND staff.status IN ('ACTIVE', 'TRIAL')
      UNION ALL
      SELECT identity.id, concat_ws(' ', student.first_name, student.last_name) AS name
      FROM visible_identities identity
      JOIN public.students student ON student.id = identity.person_id AND identity.role = 'student'
      JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
      WHERE p_role = 'tutor' OR student.account_class = 'external' OR student.user_id = p_actor_user_id
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY id), '[]'::jsonb)
    INTO participants FROM names;
  END IF;
  RETURN jsonb_build_object('online', is_online, 'participants', participants);
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_call_status(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_status(uuid, uuid, text) TO service_role;

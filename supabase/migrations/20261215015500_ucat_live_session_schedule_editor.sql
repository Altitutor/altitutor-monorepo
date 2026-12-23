CREATE FUNCTION public.ucat_live_session_schedule(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  SELECT jsonb_build_object('name', COALESCE(delivery.name, session.long_name, session.short_name),
    'start_at', session.start_at, 'end_at', session.end_at,
    'editable', COALESCE(delivery.online, false) AND NOT EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = session.id))
  INTO result
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  LEFT JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence;
  IF result IS NULL THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_session_schedule(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_session_schedule(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_update_session_schedule(p_actor_user_id uuid, p_session_id uuid, p_name text, p_start_at timestamptz, p_duration_minutes integer, p_expected_name text, p_expected_start_at timestamptz, p_expected_end_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_name text; current_start timestamptz; current_end timestamptz; is_online boolean;
BEGIN
  SELECT COALESCE(delivery.name, session.long_name, session.short_name), session.start_at, session.end_at, COALESCE(delivery.online, false)
  INTO current_name, current_start, current_end, is_online
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  LEFT JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence
  FOR UPDATE OF session;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  IF NOT is_online OR EXISTS (SELECT 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id)
    OR current_name IS DISTINCT FROM p_expected_name OR current_start IS DISTINCT FROM p_expected_start_at OR current_end IS DISTINCT FROM p_expected_end_at
  THEN RAISE EXCEPTION 'Session schedule is no longer editable' USING ERRCODE = 'PT409'; END IF;
  IF p_name IS NULL OR length(trim(p_name)) NOT BETWEEN 1 AND 150 OR p_start_at IS NULL OR NOT isfinite(p_start_at)
    OR p_duration_minutes IS NULL OR p_duration_minutes NOT BETWEEN 15 AND 180
  THEN RAISE EXCEPTION 'Invalid online session details' USING ERRCODE = '22023'; END IF;
  UPDATE public.ucat_live_session_delivery SET name = trim(p_name) WHERE session_id = p_session_id;
  UPDATE public.sessions SET long_name = trim(p_name), short_name = trim(p_name), start_at = p_start_at,
    end_at = p_start_at + make_interval(mins => p_duration_minutes) WHERE id = p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_update_session_schedule(uuid, uuid, text, timestamptz, integer, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_update_session_schedule(uuid, uuid, text, timestamptz, integer, text, timestamptz, timestamptz) TO service_role;

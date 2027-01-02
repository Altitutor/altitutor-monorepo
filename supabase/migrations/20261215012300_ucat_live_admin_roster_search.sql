CREATE FUNCTION public.ucat_live_admin_roster_candidates(p_session_id uuid, p_search text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  result jsonb;
  search_text text := lower(trim(coalesce(p_search, '')));
BEGIN
  IF NOT public.is_adminstaff_active() THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ucat_live_sessions live
    JOIN public.sessions session ON session.id = live.session_id
    JOIN public.subjects subject ON subject.id = session.subject_id
    WHERE live.session_id = p_session_id AND live.ended_at IS NULL
      AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT'
  ) THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(candidate) ORDER BY candidate.first_name, candidate.last_name, candidate.id), '[]'::jsonb)
  INTO result
  FROM (
    SELECT student.id, student.first_name, student.last_name, student.status, student.email
    FROM public.students student
    WHERE student.deleted_at IS NULL
      AND (student.status IN ('ACTIVE', 'TRIAL') OR student.status IS NULL)
      AND (search_text = '' OR lower(concat_ws(' ', student.first_name, student.last_name)) LIKE '%' || search_text || '%'
        OR lower(coalesce(student.email, '')) LIKE '%' || search_text || '%')
    ORDER BY student.first_name, student.last_name, student.id
    LIMIT 50
  ) candidate;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_admin_roster_candidates(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ucat_live_admin_roster_candidates(uuid,text) TO authenticated, service_role;

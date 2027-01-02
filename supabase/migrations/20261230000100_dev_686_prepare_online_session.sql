-- Share the bounded directory search between standalone setup and roster editing.
CREATE FUNCTION public.ucat_live_roster_candidates(p_search text)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(candidate) ORDER BY candidate.name, candidate.id), '[]'::jsonb)
  FROM (
    SELECT student.id, concat_ws(' ', student.first_name, student.last_name) AS name
    FROM public.students student
    WHERE length(trim(p_search)) BETWEEN 2 AND 100
      AND strpos(lower(concat_ws(' ', student.first_name, student.last_name)), lower(trim(p_search))) > 0
      AND public.ucat_live_roster_student_eligible(student.id)
    ORDER BY student.first_name, student.last_name, student.id
    LIMIT 30
  ) candidate;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_standalone_roster(
  p_actor_user_id uuid, p_session_id uuid, p_search text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.ucat_live_standalone_roster_actor(p_actor_user_id, p_session_id) IS NULL THEN
    RETURN jsonb_build_object('editable', false, 'candidates', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('editable', true, 'candidates', public.ucat_live_roster_candidates(p_search));
END;
$$;

CREATE FUNCTION public.ucat_live_online_session_candidates(p_actor_user_id uuid, p_search text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_resource_catalog_access(p_actor_user_id, NULL);
  RETURN public.ucat_live_roster_candidates(p_search);
END;
$$;

-- A bad roster or attachment must roll back the schedule, delivery and host alongside it.
CREATE FUNCTION public.ucat_live_create_prepared_online_session(
  p_actor_user_id uuid, p_name text, p_start_at timestamptz, p_duration_minutes integer,
  p_student_ids uuid[], p_attachments jsonb
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  created_session_id uuid;
BEGIN
  PERFORM public.ucat_live_resource_catalog_access(p_actor_user_id, NULL);

  IF p_student_ids IS NULL OR jsonb_typeof(p_attachments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid session preparation' USING ERRCODE = '22023';
  END IF;

  created_session_id := public.ucat_live_create_online_session(p_actor_user_id, p_name, p_start_at, p_duration_minutes);

  IF cardinality(p_student_ids) > 0 THEN
    IF p_start_at + make_interval(mins => p_duration_minutes) <= now() THEN
      RAISE EXCEPTION 'A student roster requires a session that has not ended' USING ERRCODE = '22023';
    END IF;
    PERFORM public.ucat_live_replace_standalone_roster(p_actor_user_id, created_session_id, '{}'::uuid[], p_student_ids);
  END IF;
  IF jsonb_array_length(p_attachments) > 0 THEN
    PERFORM public.ucat_live_replace_prepared_attachments(p_actor_user_id, created_session_id, '{}'::uuid[], p_attachments);
  END IF;
  RETURN created_session_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_roster_candidates(text),
  public.ucat_live_online_session_candidates(uuid, text),
  public.ucat_live_create_prepared_online_session(uuid, text, timestamptz, integer, uuid[], jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_online_session_candidates(uuid, text),
  public.ucat_live_create_prepared_online_session(uuid, text, timestamptz, integer, uuid[], jsonb)
  TO service_role;

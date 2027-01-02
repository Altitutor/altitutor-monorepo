ALTER TABLE public.ucat_live_presence_incarnations ADD COLUMN reservation_request_id uuid;

CREATE FUNCTION public.ucat_live_reserve_presence(
  p_actor_user_id uuid,
  p_session_id uuid,
  p_actor_role text,
  p_revision integer,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing public.ucat_live_presence_incarnations%ROWTYPE;
  result jsonb;
BEGIN
  IF p_request_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 2147483646 THEN
    RAISE EXCEPTION 'Invalid presence reservation' USING ERRCODE = '22023';
  END IF;
  -- Serialize replays with the existing reserve, enter, refresh and leave commands.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_session_id::text || ':' || p_actor_user_id::text || ':' || p_actor_role, 0)
  );
  -- Also verifies assignment for a replay that needs no mutation.
  PERFORM public.ucat_live_presence_command(p_actor_user_id, p_session_id, p_actor_role, 'version');

  SELECT * INTO existing FROM public.ucat_live_presence_incarnations
  WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND actor_role = p_actor_role;
  IF existing.reservation_request_id = p_request_id AND existing.revision = p_revision + 1
    AND existing.state <> 'closed'
  THEN
    RETURN jsonb_build_object('revision', existing.revision, 'active', existing.state = 'active');
  END IF;

  result := public.ucat_live_presence_command(p_actor_user_id, p_session_id, p_actor_role, 'reserve', p_revision);
  UPDATE public.ucat_live_presence_incarnations SET reservation_request_id = p_request_id
  WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND actor_role = p_actor_role;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_reserve_presence(uuid, uuid, text, integer, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_reserve_presence(uuid, uuid, text, integer, uuid)
  TO service_role;

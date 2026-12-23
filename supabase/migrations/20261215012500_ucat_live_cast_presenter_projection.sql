CREATE FUNCTION public.ucat_live_cast_presenter_projection(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE cast_row public.ucat_live_cast_state%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  SELECT state.* INTO cast_row FROM public.ucat_live_cast_state state
  JOIN public.ucat_live_sessions live ON live.session_id = state.session_id AND live.ended_at IS NULL
    AND live.active_block_id = state.block_id AND live.revision = state.session_revision
  WHERE state.session_id = p_session_id AND state.generation = p_generation AND state.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  IF cast_row.presenter_user_id IS DISTINCT FROM p_actor_user_id THEN
    RAISE EXCEPTION 'Not the cast presenter' USING ERRCODE = '42501';
  END IF;
  RETURN cast_row.projection;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_projection(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presenter_projection(uuid,uuid,bigint) TO service_role;

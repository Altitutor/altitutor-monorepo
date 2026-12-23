CREATE FUNCTION public.ucat_online_cast_write_ink(
  p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid,
  p_generation bigint, p_strokes jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; state public.ucat_online_cast_state%ROWTYPE;
  stroke jsonb; point jsonb; region text; option_index integer; normalized jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501'; END IF;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  SELECT * INTO state FROM public.ucat_online_cast_state WHERE session_id = p_session_id FOR UPDATE;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true
    OR live.session_id IS NULL OR live.ended_at IS NOT NULL OR state.session_id IS NULL OR NOT state.active
    OR state.presenter_user_id IS DISTINCT FROM p_actor_user_id OR state.generation IS DISTINCT FROM p_generation
    OR state.block_id IS DISTINCT FROM p_block_id OR state.question_id IS DISTINCT FROM p_question_id
    OR live.active_block_id IS DISTINCT FROM state.block_id OR live.revision IS DISTINCT FROM state.session_revision THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  IF jsonb_typeof(p_strokes) IS DISTINCT FROM 'array' OR octet_length(p_strokes::text) > 262144 THEN
    RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_strokes) > 200 THEN RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023'; END IF;
  FOR stroke IN SELECT value FROM jsonb_array_elements(p_strokes) LOOP
    IF jsonb_typeof(stroke) IS DISTINCT FROM 'object' OR NOT (stroke ?& ARRAY['region', 'points', 'tool', 'colour'])
      OR (stroke - 'region' - 'points' - 'tool' - 'colour') <> '{}'::jsonb OR jsonb_typeof(stroke->'region') IS DISTINCT FROM 'string'
      OR jsonb_typeof(stroke->'points') IS DISTINCT FROM 'array' OR jsonb_typeof(stroke->'tool') IS DISTINCT FROM 'string'
      OR jsonb_typeof(stroke->'colour') IS DISTINCT FROM 'string'
      OR stroke->>'tool' NOT IN ('pen', 'highlighter', 'laser-dot', 'laser-trail')
      OR stroke->>'colour' NOT IN ('#2563eb', '#e11d48', '#16a34a', '#ef4444') THEN
      RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023';
    END IF;
    region := stroke->>'region';
    IF region NOT IN ('stem', 'prompt') THEN
      IF left(region, 7) <> 'option:' OR octet_length(substring(region FROM 8)) NOT BETWEEN 1 AND 256 THEN RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023'; END IF;
      SELECT (item.ordinality - 1)::integer INTO option_index
      FROM jsonb_array_elements_text(state.option_ids) WITH ORDINALITY item(value, ordinality)
      WHERE item.value = substring(region FROM 8);
      IF option_index IS NULL OR option_index >= jsonb_array_length(state.projection->'options') OR option_index > 99 THEN
        RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023';
      END IF;
      stroke := jsonb_set(stroke, '{region}', to_jsonb('option:' || option_index::text));
    END IF;
    IF jsonb_array_length(stroke->'points') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023'; END IF;
    FOR point IN SELECT value FROM jsonb_array_elements(stroke->'points') LOOP
      IF jsonb_typeof(point) IS DISTINCT FROM 'object' OR NOT (point ?& ARRAY['x', 'y'])
        OR (point - 'x' - 'y') <> '{}'::jsonb OR jsonb_typeof(point->'x') IS DISTINCT FROM 'number'
        OR jsonb_typeof(point->'y') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023';
      END IF;
      IF (point->>'x')::numeric NOT BETWEEN 0 AND 1 OR (point->>'y')::numeric NOT BETWEEN 0 AND 1 THEN
        RAISE EXCEPTION 'Invalid ink' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    normalized := normalized || jsonb_build_array(stroke);
  END LOOP;
  UPDATE public.ucat_online_cast_state SET ink = normalized WHERE session_id = p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_write_ink(uuid,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_write_ink(uuid,uuid,uuid,uuid,bigint,jsonb) TO service_role;

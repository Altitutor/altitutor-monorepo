CREATE TABLE public.ucat_live_cast_state (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL CHECK (generation > 0),
  block_id uuid NOT NULL,
  session_revision integer NOT NULL,
  active boolean NOT NULL DEFAULT true,
  presenter_user_id uuid NOT NULL,
  projection jsonb NOT NULL
);
ALTER TABLE public.ucat_live_cast_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_cast_state FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_cast_plain_text(p_content jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE node jsonb; result text := ''; part text;
BEGIN
  IF jsonb_typeof(p_content) <> 'object' THEN RETURN ''; END IF;
  IF p_content->>'type' = 'text' THEN
    IF jsonb_typeof(p_content->'text') = 'string' THEN RETURN p_content->>'text'; END IF;
    RETURN '';
  END IF;
  IF p_content->>'type' NOT IN ('doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote')
    OR jsonb_typeof(p_content->'content') IS DISTINCT FROM 'array' THEN RETURN ''; END IF;
  FOR node IN SELECT value FROM jsonb_array_elements(p_content->'content') LOOP
    part := public.ucat_live_cast_plain_text(node);
    IF part <> '' THEN result := concat_ws(' ', NULLIF(result, ''), part); END IF;
  END LOOP;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_plain_text(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_cast_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  content jsonb; projection jsonb; next_generation bigint;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  IF live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE id = p_block_id AND session_id = p_session_id AND resource_kind IN ('question', 'stem');
  IF NOT FOUND THEN RAISE EXCEPTION 'This block cannot be cast' USING ERRCODE = 'PT409'; END IF;
  SELECT public.ucat_question_content_snapshot(question.id) INTO content
  FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE question.id = p_question_id AND question.deleted_at IS NULL AND stem.deleted_at IS NULL
    AND ((block.resource_kind = 'question' AND question.id = block.resource_id)
      OR (block.resource_kind = 'stem' AND question.question_stem_id = block.resource_id));
  IF content IS NULL THEN RAISE EXCEPTION 'Question is not in this block' USING ERRCODE = '22023'; END IF;
  projection := jsonb_build_object(
    'stem', public.ucat_live_cast_plain_text(content->'stem'->'stemText'),
    'prompt', public.ucat_live_cast_plain_text(content->'question'->'questionText'),
    'options', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_plain_text(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
  );
  INSERT INTO public.ucat_live_cast_state (session_id, generation, block_id, session_revision, presenter_user_id, projection)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, projection)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_live_cast_state.generation + 1,
    block_id = EXCLUDED.block_id, session_revision = EXCLUDED.session_revision, active = true, presenter_user_id = EXCLUDED.presenter_user_id, projection = EXCLUDED.projection
  RETURNING generation INTO next_generation;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_begin(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_begin(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_cast_projection(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE cast_row public.ucat_live_cast_state%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'student');
  SELECT state.* INTO cast_row FROM public.ucat_live_cast_state state
  JOIN public.ucat_live_sessions live ON live.session_id = state.session_id AND live.ended_at IS NULL AND live.active_block_id = state.block_id AND live.revision = state.session_revision
  WHERE state.session_id = p_session_id AND state.generation = p_generation AND state.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  PERFORM public.ucat_live_media_actor(cast_row.presenter_user_id, p_session_id, 'tutor');
  RETURN cast_row.projection;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_projection(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_projection(uuid,uuid,bigint) TO service_role;

CREATE FUNCTION public.ucat_live_cast_invalidate_presenter() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.last_seen_at <= now() - interval '35 seconds' THEN
    UPDATE public.ucat_live_cast_state SET active = false, generation = generation + 1
    WHERE session_id = OLD.session_id AND active AND presenter_user_id = (SELECT user_id FROM public.staff WHERE id = OLD.staff_id);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_invalidate_presenter() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_cast_presenter_departure AFTER DELETE OR UPDATE OF last_seen_at ON public.ucat_live_session_presence
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_cast_invalidate_presenter();

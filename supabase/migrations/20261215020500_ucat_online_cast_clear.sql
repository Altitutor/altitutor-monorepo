CREATE FUNCTION public.ucat_online_cast_presenter_available(p_actor_user_id uuid, p_session_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RETURN false; END IF;
  RETURN public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_presenter_available(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_presenter_available(uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_online_cast_clear(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501';
  END IF;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.ucat_online_cast_state
  SET active = false, generation = generation + 1, ink = '[]'::jsonb
  WHERE session_id = p_session_id AND active AND presenter_user_id = p_actor_user_id AND generation = p_generation;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_clear(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_clear(uuid,uuid,bigint) TO service_role;

CREATE FUNCTION public.ucat_online_cast_present_module_question(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid, p_module_block_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  content jsonb; projection jsonb; next_generation bigint;
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501'; END IF;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true
      OR live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks
  WHERE id = p_block_id AND session_id = p_session_id AND resource_kind = 'learning-module';
  IF NOT FOUND THEN RAISE EXCEPTION 'This block cannot be cast' USING ERRCODE = 'PT409'; END IF;
  SELECT public.ucat_question_content_snapshot(question.id) INTO content
  FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE question.id = p_question_id AND question.deleted_at IS NULL AND stem.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.ucat_learning_modules module
      JOIN public.ucat_learning_module_blocks placement ON placement.learning_module_id = module.id
      WHERE module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
        AND placement.id = p_module_block_id AND placement.deleted_at IS NULL
        AND ((placement.block_type = 'question' AND placement.question_id = question.id)
          OR (placement.block_type = 'question_stem' AND placement.question_stem_id = stem.id))
    );
  IF content IS NULL THEN RAISE EXCEPTION 'Question is not in this block' USING ERRCODE = '22023'; END IF;
  projection := jsonb_build_object(
    'stem', public.ucat_live_cast_plain_text(content->'stem'->'stemText'),
    'prompt', public.ucat_live_cast_plain_text(content->'question'->'questionText'),
    'options', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_plain_text(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb),
    'stemRich', public.ucat_online_cast_rich_without_images(content->'stem'->'stemText'),
    'promptRich', public.ucat_online_cast_rich_without_images(content->'question'->'questionText'),
    'optionsRich', COALESCE((SELECT jsonb_agg(public.ucat_online_cast_rich_without_images(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
  );
  INSERT INTO public.ucat_online_cast_state (session_id, generation, block_id, session_revision, presenter_user_id, question_id, projection, option_ids)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, p_question_id, projection,
    COALESCE((SELECT jsonb_agg(option.value->>'id' ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb))
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_online_cast_state.generation + 1,
    block_id = EXCLUDED.block_id, session_revision = EXCLUDED.session_revision,
    presenter_user_id = EXCLUDED.presenter_user_id, question_id = EXCLUDED.question_id,
    active = true, projection = EXCLUDED.projection, option_ids = EXCLUDED.option_ids, ink = '[]'::jsonb
  RETURNING generation INTO next_generation;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_present_module_question(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_present_module_question(uuid,uuid,uuid,uuid,uuid) TO service_role;


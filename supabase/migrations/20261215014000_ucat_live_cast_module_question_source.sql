ALTER TABLE public.ucat_live_cast_question ADD COLUMN module_block_id uuid;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid)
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
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE id = p_block_id AND session_id = p_session_id AND resource_kind IN ('question', 'stem', 'set', 'mock');
  IF NOT FOUND THEN RAISE EXCEPTION 'This block cannot be cast' USING ERRCODE = 'PT409'; END IF;
  SELECT public.ucat_question_content_snapshot(question.id) INTO content
  FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE question.id = p_question_id AND question.deleted_at IS NULL AND stem.deleted_at IS NULL
    AND ((block.resource_kind = 'question' AND question.id = block.resource_id)
      OR (block.resource_kind = 'stem' AND question.question_stem_id = block.resource_id)
      OR (block.resource_kind = 'set' AND EXISTS (SELECT 1 FROM public.question_stems_question_sets member WHERE member.question_set_id = block.resource_id AND member.question_stem_id = question.question_stem_id))
      OR (block.resource_kind = 'mock' AND EXISTS (SELECT 1 FROM public.question_stems_question_sets member JOIN public.question_sets set_item ON set_item.id = member.question_set_id AND set_item.deleted_at IS NULL WHERE set_item.mock_id = block.resource_id AND member.question_stem_id = question.question_stem_id)));

  IF content IS NULL THEN RAISE EXCEPTION 'Question is not in this block' USING ERRCODE = '22023'; END IF;
  projection := jsonb_build_object(
    'stem', public.ucat_live_cast_plain_text(content->'stem'->'stemText'),
    'prompt', public.ucat_live_cast_plain_text(content->'question'->'questionText'),
    'options', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_plain_text(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb),
    'stemRich', public.ucat_live_cast_rich_document(content->'stem'->'stemText'),
    'promptRich', public.ucat_live_cast_rich_document(content->'question'->'questionText'),
    'optionsRich', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_rich_document(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
  );
  INSERT INTO public.ucat_live_cast_state (session_id, generation, block_id, session_revision, presenter_user_id, projection)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, projection)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_live_cast_state.generation + 1,
    block_id = EXCLUDED.block_id, session_revision = EXCLUDED.session_revision, active = true, presenter_user_id = EXCLUDED.presenter_user_id, projection = EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_question (session_id, generation, question_id, option_ids)
  VALUES (p_session_id, next_generation, p_question_id, COALESCE((SELECT jsonb_agg(option.value->'id' ORDER BY option.ordinality) FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb))
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, question_id = EXCLUDED.question_id, option_ids = EXCLUDED.option_ids, module_block_id = NULL;
  RETURN next_generation;
END;
$$;

CREATE FUNCTION public.ucat_live_cast_module_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_question_id uuid)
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
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE id = p_block_id AND session_id = p_session_id AND resource_kind = 'learning-module';
  IF NOT FOUND THEN RAISE EXCEPTION 'This block cannot be cast' USING ERRCODE = 'PT409'; END IF;
  SELECT public.ucat_question_content_snapshot(question.id) INTO content
  FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE question.id = p_question_id AND question.deleted_at IS NULL AND stem.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM public.ucat_learning_module_blocks placement
      WHERE placement.id = p_module_block_id AND placement.learning_module_id = block.resource_id AND placement.deleted_at IS NULL
        AND ((placement.block_type = 'question' AND placement.question_id = question.id)
          OR (placement.block_type = 'question_stem' AND placement.question_stem_id = question.question_stem_id)));


  IF content IS NULL THEN RAISE EXCEPTION 'Question is not in this block' USING ERRCODE = '22023'; END IF;
  projection := jsonb_build_object(
    'stem', public.ucat_live_cast_plain_text(content->'stem'->'stemText'),
    'prompt', public.ucat_live_cast_plain_text(content->'question'->'questionText'),
    'options', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_plain_text(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb),
    'stemRich', public.ucat_live_cast_rich_document(content->'stem'->'stemText'),
    'promptRich', public.ucat_live_cast_rich_document(content->'question'->'questionText'),
    'optionsRich', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_rich_document(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
  );
  INSERT INTO public.ucat_live_cast_state (session_id, generation, block_id, session_revision, presenter_user_id, projection)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, projection)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_live_cast_state.generation + 1,
    block_id = EXCLUDED.block_id, session_revision = EXCLUDED.session_revision, active = true, presenter_user_id = EXCLUDED.presenter_user_id, projection = EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_question (session_id, generation, question_id, option_ids, module_block_id)
  VALUES (p_session_id, next_generation, p_question_id, COALESCE((SELECT jsonb_agg(option.value->'id' ORDER BY option.ordinality) FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb), p_module_block_id)
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, question_id = EXCLUDED.question_id, option_ids = EXCLUDED.option_ids, module_block_id = EXCLUDED.module_block_id;
  RETURN next_generation;
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_cast_module_begin(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_module_begin(uuid,uuid,uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_presented_source(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE content jsonb; selected public.ucat_live_cast_question%ROWTYPE; current_cast public.ucat_live_cast_state%ROWTYPE;
BEGIN
  content := public.ucat_live_cast_presenter_projection(p_actor_user_id, p_session_id, p_generation);
  SELECT * INTO current_cast FROM public.ucat_live_cast_state WHERE session_id = p_session_id AND generation = p_generation AND active;
  SELECT * INTO selected FROM public.ucat_live_cast_question WHERE session_id = p_session_id AND generation = p_generation;
  IF current_cast.session_id IS NULL OR selected.question_id IS NULL THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  IF selected.module_block_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_session_blocks block
    JOIN public.ucat_questions question ON question.id = selected.question_id AND question.deleted_at IS NULL
    JOIN public.question_stems stem ON stem.id = question.question_stem_id AND stem.deleted_at IS NULL
    WHERE block.id = current_cast.block_id AND (
      (block.resource_kind = 'question' AND block.resource_id = question.id)
      OR (block.resource_kind = 'stem' AND block.resource_id = question.question_stem_id)
      OR (block.resource_kind = 'set' AND EXISTS (SELECT 1 FROM public.question_stems_question_sets member WHERE member.question_set_id = block.resource_id AND member.question_stem_id = question.question_stem_id))
      OR (block.resource_kind = 'mock' AND EXISTS (SELECT 1 FROM public.question_stems_question_sets member JOIN public.question_sets set_item ON set_item.id = member.question_set_id AND set_item.deleted_at IS NULL WHERE set_item.mock_id = block.resource_id AND member.question_stem_id = question.question_stem_id))
    )
  ) THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  IF selected.module_block_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_session_blocks block
    JOIN public.ucat_learning_module_blocks placement ON placement.id = selected.module_block_id AND placement.learning_module_id = block.resource_id AND placement.deleted_at IS NULL
    JOIN public.ucat_questions question ON question.id = selected.question_id AND question.deleted_at IS NULL
    WHERE block.id = current_cast.block_id AND block.resource_kind = 'learning-module'
      AND ((placement.block_type = 'question' AND placement.question_id = question.id)
        OR (placement.block_type = 'question_stem' AND placement.question_stem_id = question.question_stem_id))
  ) THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('sessionId', current_cast.session_id, 'blockId', current_cast.block_id,
    'revision', current_cast.session_revision, 'generation', current_cast.generation, 'questionId', selected.question_id,
    'optionIds', selected.option_ids, 'moduleBlockId', selected.module_block_id, 'projection', content);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) TO service_role;

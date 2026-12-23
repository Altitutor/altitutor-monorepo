CREATE FUNCTION public.ucat_online_cast_present_content(
  p_actor_user_id uuid, p_session_id uuid, p_block_id uuid,
  p_kind text, p_item_id uuid, p_module_block_id uuid
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  placement public.ucat_learning_module_blocks%ROWTYPE; item public.ucat_skill_trainer_items%ROWTYPE;
  trainer_key text; stem jsonb; prompt text; answers jsonb := '[]'::jsonb; answer_ids jsonb := '[]'::jsonb;
  projection jsonb; next_generation bigint;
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
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE id = p_block_id AND session_id = p_session_id;
  IF p_kind = 'lesson' AND p_module_block_id IS NULL THEN
    SELECT source.* INTO placement
    FROM public.ucat_learning_modules module
    JOIN public.ucat_learning_module_blocks source ON source.learning_module_id = module.id AND source.id = p_item_id AND source.deleted_at IS NULL AND source.block_type = 'text'
    WHERE block.resource_kind = 'learning-module' AND module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
      AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous WHERE previous.learning_module_id = module.id AND previous.deleted_at IS NULL AND (previous.index, previous.id) < (source.index, source.id) ORDER BY previous.index DESC, previous.id DESC LIMIT 1), '') NOT IN ('question', 'question_stem');
    IF placement.id IS NULL THEN RAISE EXCEPTION 'Lesson content unavailable' USING ERRCODE = 'PT409'; END IF;
    stem := public.ucat_online_cast_rich_without_images(placement.content->'body');
  ELSIF p_kind = 'trainer' THEN
    SELECT trainer_item.* INTO item FROM public.ucat_skill_trainer_items trainer_item
    WHERE trainer_item.id = p_item_id AND (
      (block.resource_kind = 'skill-trainer' AND p_module_block_id IS NULL AND trainer_item.skill_trainer_id = block.resource_id AND trainer_item.id = ANY(block.trainer_item_ids))
      OR (block.resource_kind = 'learning-module' AND p_module_block_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.ucat_live_module_trainer_queues queue
        JOIN public.ucat_learning_modules module ON module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
        JOIN public.ucat_learning_module_blocks source ON source.id = queue.module_block_id AND source.learning_module_id = module.id AND source.deleted_at IS NULL AND source.block_type = 'skill_trainer'
        WHERE queue.block_id = block.id AND queue.module_block_id = p_module_block_id AND queue.trainer_id = trainer_item.skill_trainer_id AND trainer_item.id = ANY(queue.item_ids)
      ))
    );
    IF item.id IS NULL THEN RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409'; END IF;
    SELECT trainer.key INTO trainer_key FROM public.ucat_skill_trainers trainer WHERE trainer.id = item.skill_trainer_id;
    IF trainer_key = 'find_word' THEN
      stem := public.ucat_online_cast_rich_without_images(item.content->'passage'); prompt := 'Place each word in its sentence.';
      IF jsonb_typeof(item.content->'keywords') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409'; END IF;
      SELECT COALESCE(jsonb_agg(entry.value->>'text' ORDER BY (entry.value->>'text') COLLATE "C", (entry.value->>'id') COLLATE "C"), '[]'::jsonb),
        COALESCE(jsonb_agg(entry.value->>'id' ORDER BY (entry.value->>'text') COLLATE "C", (entry.value->>'id') COLLATE "C"), '[]'::jsonb)
      INTO answers, answer_ids FROM jsonb_array_elements(item.content->'keywords') entry(value)
      WHERE jsonb_typeof(entry.value->'id') = 'string' AND octet_length(entry.value->>'id') BETWEEN 1 AND 256
        AND jsonb_typeof(entry.value->'text') = 'string';
      IF jsonb_array_length(answers) > 100 OR jsonb_array_length(answers) <> jsonb_array_length(item.content->'keywords') OR
        (SELECT count(DISTINCT entry.value->>'id') FROM jsonb_array_elements(item.content->'keywords') entry(value)) <> jsonb_array_length(answers) THEN
        RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409';
      END IF;
    ELSIF trainer_key = 'find_concept' THEN
      stem := public.ucat_online_cast_rich_without_images(item.content->'passage'); prompt := item.content->>'concept';
    ELSIF trainer_key = 'quick_syllogism' THEN prompt := item.content->>'statement';
    ELSIF trainer_key IN ('mental_maths', 'calculator_maths') THEN
      prompt := item.content->>'expression';
      IF trainer_key = 'calculator_maths' AND item.content ? 'question' THEN stem := public.ucat_online_cast_rich_without_images(item.content->'question'); END IF;
    ELSIF trainer_key = 'numpad_speed' THEN prompt := item.content->>'label';
    ELSE RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409'; END IF;
  ELSE RAISE EXCEPTION 'Cast source unavailable' USING ERRCODE = '22023'; END IF;
  IF COALESCE(prompt, '') = '' AND stem IS NULL THEN RAISE EXCEPTION 'Cast source unavailable' USING ERRCODE = 'PT409'; END IF;
  projection := jsonb_build_object('stem', COALESCE(public.ucat_live_cast_plain_text(stem), ''), 'prompt', COALESCE(prompt, ''), 'options', answers,
    'stemRich', stem, 'promptRich', NULL, 'optionsRich', (SELECT COALESCE(jsonb_agg(NULL::jsonb ORDER BY value.ordinality), '[]'::jsonb) FROM jsonb_array_elements(answers) WITH ORDINALITY value(item, ordinality)));
  INSERT INTO public.ucat_online_cast_state(session_id, generation, block_id, session_revision, presenter_user_id, question_id, projection, option_ids)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, p_item_id, projection, answer_ids)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_online_cast_state.generation + 1, block_id = EXCLUDED.block_id,
    session_revision = EXCLUDED.session_revision, presenter_user_id = EXCLUDED.presenter_user_id, question_id = EXCLUDED.question_id,
    active = true, projection = EXCLUDED.projection, option_ids = EXCLUDED.option_ids, ink = '[]'::jsonb
  RETURNING generation INTO next_generation;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_present_content(uuid,uuid,uuid,text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_present_content(uuid,uuid,uuid,text,uuid,uuid) TO service_role;

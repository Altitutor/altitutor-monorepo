CREATE TABLE public.ucat_live_cast_trainer_item (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL,
  module_block_id uuid,
  trainer_item_id uuid NOT NULL REFERENCES public.ucat_skill_trainer_items(id) ON DELETE CASCADE,
  option_ids jsonb NOT NULL,
  content_hash text NOT NULL
);
ALTER TABLE public.ucat_live_cast_trainer_item ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_cast_trainer_item FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_live_cast_trainer_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_item_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE; item public.ucat_skill_trainer_items%ROWTYPE;
  trainer_key text; stem jsonb; prompt text; answers jsonb := '[]'::jsonb; answer_ids jsonb := '[]'::jsonb; projection jsonb; next_generation bigint;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  IF live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409'; END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE id = p_block_id AND session_id = p_session_id;
  SELECT trainer_item.* INTO item FROM public.ucat_skill_trainer_items trainer_item
  WHERE trainer_item.id = p_item_id AND (
    (block.resource_kind = 'skill-trainer' AND p_module_block_id IS NULL AND trainer_item.skill_trainer_id = block.resource_id AND trainer_item.id = ANY(block.trainer_item_ids))
    OR (block.resource_kind = 'learning-module' AND p_module_block_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.ucat_live_module_trainer_queues queue
      JOIN public.ucat_learning_module_blocks placement ON placement.id = queue.module_block_id AND placement.learning_module_id = block.resource_id AND placement.deleted_at IS NULL AND placement.block_type = 'skill_trainer'
      WHERE queue.block_id = block.id AND queue.module_block_id = p_module_block_id AND queue.trainer_id = trainer_item.skill_trainer_id AND trainer_item.id = ANY(queue.item_ids)
    ))
  );
  IF item.id IS NULL THEN RAISE EXCEPTION 'Trainer item is not in this block' USING ERRCODE = '22023'; END IF;
  SELECT trainer.key INTO trainer_key FROM public.ucat_skill_trainers trainer WHERE trainer.id = item.skill_trainer_id;
  IF trainer_key = 'find_word' THEN
    stem := public.ucat_live_cast_rich_document(item.content->'passage'); prompt := 'Place each word in its sentence.';
    IF jsonb_typeof(item.content->'keywords') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409'; END IF;
    SELECT COALESCE(jsonb_agg(entry.value->>'text' ORDER BY (entry.value->>'text') COLLATE "C", (entry.value->>'id') COLLATE "C"), '[]'::jsonb), COALESCE(jsonb_agg(entry.value->>'id' ORDER BY (entry.value->>'text') COLLATE "C", (entry.value->>'id') COLLATE "C"), '[]'::jsonb)
    INTO answers, answer_ids FROM jsonb_array_elements(item.content->'keywords') WITH ORDINALITY entry(value, ordinality)
    WHERE jsonb_typeof(entry.value->'id') = 'string' AND jsonb_typeof(entry.value->'text') = 'string';
    IF jsonb_array_length(answers) <> jsonb_array_length(item.content->'keywords') OR (SELECT count(DISTINCT id.value) FROM jsonb_array_elements_text(answer_ids) id(value)) <> jsonb_array_length(answer_ids) THEN RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409'; END IF;
  ELSIF trainer_key = 'find_concept' THEN
    stem := public.ucat_live_cast_rich_document(item.content->'passage'); prompt := item.content->>'concept';
  ELSIF trainer_key = 'quick_syllogism' THEN
    prompt := item.content->>'statement';
  ELSIF trainer_key IN ('mental_maths', 'calculator_maths') THEN
    prompt := item.content->>'expression';
    IF trainer_key = 'calculator_maths' AND item.content ? 'question' THEN stem := public.ucat_live_cast_rich_document(item.content->'question'); END IF;
  ELSIF trainer_key = 'numpad_speed' THEN
    prompt := item.content->>'label';
  ELSE RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409';
  END IF;
  IF (prompt IS NULL OR prompt = '') AND stem IS NULL THEN RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409'; END IF;
  IF stem IS NOT NULL AND jsonb_path_exists(stem, '$.** ? (@.type == "image")') THEN RAISE EXCEPTION 'Trainer image unavailable' USING ERRCODE = 'PT409'; END IF;
  projection := jsonb_build_object('stem', COALESCE(public.ucat_live_cast_plain_text(stem), ''), 'prompt', COALESCE(prompt, ''), 'options', answers,
    'stemRich', stem, 'promptRich', NULL, 'optionsRich', (SELECT COALESCE(jsonb_agg(NULL::jsonb ORDER BY value.ordinality), '[]'::jsonb) FROM jsonb_array_elements(answers) WITH ORDINALITY value(item, ordinality)));
  INSERT INTO public.ucat_live_cast_state(session_id,generation,block_id,session_revision,presenter_user_id,projection)
  VALUES (p_session_id,1,p_block_id,live.revision,p_actor_user_id,projection)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_live_cast_state.generation + 1, block_id = EXCLUDED.block_id,
    session_revision = EXCLUDED.session_revision, active = true, presenter_user_id = EXCLUDED.presenter_user_id, projection = EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_trainer_item(session_id,generation,module_block_id,trainer_item_id,option_ids,content_hash)
  VALUES (p_session_id,next_generation,p_module_block_id,p_item_id,answer_ids,md5(item.content::text))
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, module_block_id = EXCLUDED.module_block_id,
    trainer_item_id = EXCLUDED.trainer_item_id, option_ids = EXCLUDED.option_ids, content_hash = EXCLUDED.content_hash;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_trainer_begin(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_trainer_begin(uuid,uuid,uuid,uuid,uuid) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) RENAME TO ucat_live_cast_presented_question_source;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_question_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_live_cast_presented_source(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE projection jsonb; cast_row public.ucat_live_cast_state%ROWTYPE; selected public.ucat_live_cast_trainer_item%ROWTYPE; question_source jsonb;
BEGIN
  projection := public.ucat_live_cast_presenter_projection(p_actor_user_id, p_session_id, p_generation);
  SELECT * INTO cast_row FROM public.ucat_live_cast_state WHERE session_id = p_session_id AND generation = p_generation AND active;
  SELECT * INTO selected FROM public.ucat_live_cast_trainer_item WHERE session_id = p_session_id AND generation = p_generation;
  IF selected.trainer_item_id IS NULL THEN
    question_source := public.ucat_live_cast_presented_question_source(p_actor_user_id, p_session_id, p_generation);
    RETURN question_source || jsonb_build_object('sourceKind', 'question', 'itemId', question_source->'questionId');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ucat_live_session_blocks block JOIN public.ucat_skill_trainer_items item ON item.id = selected.trainer_item_id AND md5(item.content::text) = selected.content_hash
    WHERE block.id = cast_row.block_id AND (
      (block.resource_kind = 'skill-trainer' AND selected.module_block_id IS NULL AND item.skill_trainer_id = block.resource_id AND item.id = ANY(block.trainer_item_ids))
      OR (block.resource_kind = 'learning-module' AND selected.module_block_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.ucat_live_module_trainer_queues queue
        JOIN public.ucat_learning_module_blocks placement ON placement.id = queue.module_block_id AND placement.learning_module_id = block.resource_id AND placement.deleted_at IS NULL AND placement.block_type = 'skill_trainer'
        WHERE queue.block_id = block.id AND queue.module_block_id = selected.module_block_id AND queue.trainer_id = item.skill_trainer_id AND item.id = ANY(queue.item_ids)
      ))
    )
  ) THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('sessionId', cast_row.session_id, 'blockId', cast_row.block_id, 'revision', cast_row.session_revision,
    'generation', cast_row.generation, 'sourceKind', 'trainer', 'itemId', selected.trainer_item_id, 'moduleBlockId', selected.module_block_id,
    'optionIds', selected.option_ids, 'projection', projection);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) RENAME TO ucat_live_cast_presenter_question_assets;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_question_assets(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presenter_assets(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source(p_actor_user_id, p_session_id, p_generation);
  IF source->>'sourceKind' = 'trainer' THEN RETURN '[]'::jsonb; END IF;
  RETURN public.ucat_live_cast_presenter_question_assets(p_actor_user_id, p_session_id, p_generation);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) TO service_role;

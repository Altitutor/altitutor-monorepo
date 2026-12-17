ALTER TABLE public.ucat_live_cast_trainer_item
  ADD COLUMN source_stem_id uuid REFERENCES public.question_stems(id) ON DELETE SET NULL;

CREATE FUNCTION public.ucat_live_cast_trainer_image_assets(p_item_id uuid, p_document jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE total integer; valid integer; assets jsonb;
BEGIN
  WITH images AS (
    SELECT image AS node FROM jsonb_path_query(p_document, '$.** ? (@.type == "image")') image
  ), resolved AS (
    SELECT image.node, file.id, file.storage_path
    FROM images image
    LEFT JOIN public.ucat_skill_trainer_items item ON item.id = p_item_id
    LEFT JOIN public.question_stems stem ON stem.id = item.source_question_stem_id AND stem.deleted_at IS NULL
    LEFT JOIN public.files file ON file.id::text = image.node->'attrs'->>'fileId'
      AND file.bucket = 'ucat-images' AND file.storage_provider = 'supabase'
      AND file.deleted_at IS NULL AND file.mimetype LIKE 'image/%'
      AND file.storage_path IS NOT NULL AND file.storage_path <> ''
      AND EXISTS (SELECT 1 FROM public.question_stems_files link WHERE link.question_stem_id = stem.id AND link.file_id = file.id)
      AND EXISTS (SELECT 1 FROM jsonb_path_query(stem.stem_text, '$.** ? (@.type == "image")') stem_image
        WHERE stem_image->'attrs'->>'fileId' = file.id::text)
  )
  SELECT count(*), count(id), COALESCE(jsonb_agg(DISTINCT jsonb_build_object('fileId', id, 'path', storage_path)
    ORDER BY jsonb_build_object('fileId', id, 'path', storage_path)) FILTER (WHERE id IS NOT NULL), '[]'::jsonb)
  INTO total, valid, assets FROM resolved;
  IF total <> valid THEN RAISE EXCEPTION 'Trainer image unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN assets;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_trainer_image_assets(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.ucat_live_cast_trainer_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_item_id uuid)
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
  IF stem IS NOT NULL THEN PERFORM public.ucat_live_cast_trainer_image_assets(item.id, stem); END IF;
  projection := jsonb_build_object('stem', COALESCE(public.ucat_live_cast_plain_text(stem), ''), 'prompt', COALESCE(prompt, ''), 'options', answers,
    'stemRich', stem, 'promptRich', NULL, 'optionsRich', (SELECT COALESCE(jsonb_agg(NULL::jsonb ORDER BY value.ordinality), '[]'::jsonb) FROM jsonb_array_elements(answers) WITH ORDINALITY value(item, ordinality)));
  INSERT INTO public.ucat_live_cast_state(session_id,generation,block_id,session_revision,presenter_user_id,projection)
  VALUES (p_session_id,1,p_block_id,live.revision,p_actor_user_id,projection)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_live_cast_state.generation + 1, block_id = EXCLUDED.block_id,
    session_revision = EXCLUDED.session_revision, active = true, presenter_user_id = EXCLUDED.presenter_user_id, projection = EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_trainer_item(session_id,generation,module_block_id,trainer_item_id,option_ids,content_hash,source_stem_id)
  VALUES (p_session_id,next_generation,p_module_block_id,p_item_id,answer_ids,md5(item.content::text),item.source_question_stem_id)
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, module_block_id = EXCLUDED.module_block_id,
    trainer_item_id = EXCLUDED.trainer_item_id, option_ids = EXCLUDED.option_ids, content_hash = EXCLUDED.content_hash, source_stem_id = EXCLUDED.source_stem_id;
  RETURN next_generation;
END;
$$;

ALTER FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) RENAME TO ucat_live_cast_presented_source_before_trainer_images;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source_before_trainer_images(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presented_source(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source_before_trainer_images(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' = 'trainer' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ucat_live_cast_trainer_item selected
      JOIN public.ucat_skill_trainer_items item ON item.id = selected.trainer_item_id
      WHERE selected.session_id = p_session_id AND selected.generation = p_generation
        AND selected.source_stem_id IS NOT DISTINCT FROM item.source_question_stem_id)
    THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
    PERFORM public.ucat_live_cast_trainer_image_assets((source->>'itemId')::uuid, source->'projection'->'stemRich');
  END IF;
  RETURN source;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) RENAME TO ucat_live_cast_presenter_assets_before_trainer_images;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets_before_trainer_images(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presenter_assets(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' = 'trainer' THEN
    RETURN public.ucat_live_cast_trainer_image_assets((source->>'itemId')::uuid, source->'projection'->'stemRich');
  END IF;
  RETURN public.ucat_live_cast_presenter_assets_before_trainer_images(p_actor_user_id,p_session_id,p_generation);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) TO service_role;

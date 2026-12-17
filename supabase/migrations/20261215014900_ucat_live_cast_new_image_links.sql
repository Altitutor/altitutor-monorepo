CREATE TABLE public.ucat_live_cast_generation_images (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL,
  assets jsonb NOT NULL
);
ALTER TABLE public.ucat_live_cast_generation_images ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_cast_generation_images FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_live_cast_authored_image_assets(p_kind text,p_source_id uuid,p_document jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE total integer; valid integer; assets jsonb;
BEGIN
  WITH images AS (SELECT image AS node FROM jsonb_path_query(p_document,'$.** ? (@.type == "image")') image), resolved AS (
    SELECT image.node,file.id,file.storage_path FROM images image
    LEFT JOIN public.files file ON file.id::text=image.node->'attrs'->>'fileId'
      AND file.bucket='ucat-images' AND file.storage_provider='supabase' AND file.deleted_at IS NULL
      AND file.mimetype LIKE 'image/%' AND NULLIF(file.storage_path,'') IS NOT NULL
      AND (
        EXISTS (SELECT 1 FROM public.ucat_live_authored_image_links link WHERE link.source_kind=p_kind AND link.source_id=p_source_id AND link.file_id=file.id)
        OR (p_kind='trainer' AND EXISTS (
          SELECT 1 FROM public.ucat_skill_trainer_items item
          JOIN public.question_stems stem ON stem.id=item.source_question_stem_id AND stem.deleted_at IS NULL
          JOIN public.question_stems_files link ON link.question_stem_id=stem.id AND link.file_id=file.id
          WHERE item.id=p_source_id AND EXISTS (SELECT 1 FROM jsonb_path_query(stem.stem_text,'$.** ? (@.type == "image")') stem_image WHERE stem_image->'attrs'->>'fileId'=file.id::text)
        ))
      )
  ) SELECT count(*),count(id),COALESCE(jsonb_agg(DISTINCT jsonb_build_object('fileId',id,'path',storage_path) ORDER BY jsonb_build_object('fileId',id,'path',storage_path)) FILTER (WHERE id IS NOT NULL),'[]'::jsonb)
  INTO total,valid,assets FROM resolved;
  IF total<>valid THEN
    IF p_kind='trainer' THEN RAISE EXCEPTION 'Trainer image unavailable' USING ERRCODE='PT409'; END IF;
    RAISE EXCEPTION 'Lesson content unavailable' USING ERRCODE='PT409';
  END IF;
  RETURN assets;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_authored_image_assets(text,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_trainer_image_assets(p_item_id uuid,p_document jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.ucat_live_cast_authored_image_assets('trainer',p_item_id,p_document)
$$;
CREATE OR REPLACE FUNCTION public.ucat_live_cast_lesson_text_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; placement public.ucat_learning_module_blocks%ROWTYPE; body jsonb; projection jsonb; next_generation bigint; assets jsonb;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  IF live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409'; END IF;
  SELECT source.* INTO placement
  FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks source ON source.learning_module_id = module.id AND source.id = p_module_block_id AND source.deleted_at IS NULL AND source.block_type = 'text'
  WHERE block.id = p_block_id AND block.session_id = p_session_id AND block.resource_kind = 'learning-module'
    AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous WHERE previous.learning_module_id = module.id AND previous.deleted_at IS NULL AND (previous.index, previous.id) < (source.index, source.id) ORDER BY previous.index DESC, previous.id DESC LIMIT 1), '') NOT IN ('question', 'question_stem');
  IF placement.id IS NULL THEN RAISE EXCEPTION 'Lesson content unavailable' USING ERRCODE = 'PT409'; END IF;
  body := public.ucat_live_cast_rich_document(placement.content->'body');
  IF body IS NULL THEN RAISE EXCEPTION 'Lesson content unavailable' USING ERRCODE = 'PT409'; END IF;
  assets := public.ucat_live_cast_authored_image_assets('lesson',placement.id,body);
  projection := jsonb_build_object('stem', public.ucat_live_cast_plain_text(body), 'prompt', '', 'options', '[]'::jsonb, 'stemRich', body, 'promptRich', NULL, 'optionsRich', '[]'::jsonb);
  INSERT INTO public.ucat_live_cast_state(session_id,generation,block_id,session_revision,presenter_user_id,projection)
  VALUES (p_session_id,1,p_block_id,live.revision,p_actor_user_id,projection)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_live_cast_state.generation + 1, block_id = EXCLUDED.block_id,
    session_revision = EXCLUDED.session_revision, active = true, presenter_user_id = EXCLUDED.presenter_user_id, projection = EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_lesson_text(session_id,generation,module_block_id,content_hash)
  VALUES (p_session_id,next_generation,p_module_block_id,md5(placement.content::text))
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, module_block_id = EXCLUDED.module_block_id, content_hash = EXCLUDED.content_hash;
  INSERT INTO public.ucat_live_cast_generation_images(session_id,generation,assets) VALUES(p_session_id,next_generation,assets)
  ON CONFLICT (session_id) DO UPDATE SET generation=EXCLUDED.generation,assets=EXCLUDED.assets;
  RETURN next_generation;
END;
$$;
ALTER FUNCTION public.ucat_live_cast_trainer_begin(uuid,uuid,uuid,uuid,uuid) RENAME TO ucat_live_cast_trainer_begin_before_new_image_links;
REVOKE ALL ON FUNCTION public.ucat_live_cast_trainer_begin_before_new_image_links(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_trainer_begin(p_actor_user_id uuid,p_session_id uuid,p_block_id uuid,p_module_block_id uuid,p_item_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE next_generation bigint; assets jsonb;
BEGIN
  next_generation := public.ucat_live_cast_trainer_begin_before_new_image_links(p_actor_user_id,p_session_id,p_block_id,p_module_block_id,p_item_id);
  SELECT public.ucat_live_cast_trainer_image_assets(p_item_id,state.projection->'stemRich') INTO assets FROM public.ucat_live_cast_state state WHERE state.session_id=p_session_id AND state.generation=next_generation;
  INSERT INTO public.ucat_live_cast_generation_images(session_id,generation,assets) VALUES(p_session_id,next_generation,assets)
  ON CONFLICT(session_id) DO UPDATE SET generation=EXCLUDED.generation,assets=EXCLUDED.assets;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_trainer_begin(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_trainer_begin(uuid,uuid,uuid,uuid,uuid) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) RENAME TO ucat_live_cast_presented_source_before_new_image_links;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source_before_new_image_links(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presented_source(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb; assets jsonb; bound jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source_before_new_image_links(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' IN ('trainer','content') THEN
    assets := public.ucat_live_cast_authored_image_assets(CASE source->>'sourceKind' WHEN 'content' THEN 'lesson' ELSE 'trainer' END,(source->>'itemId')::uuid,source->'projection'->'stemRich');
    SELECT snapshot.assets INTO bound FROM public.ucat_live_cast_generation_images snapshot WHERE snapshot.session_id=p_session_id AND snapshot.generation=p_generation;
    IF bound IS DISTINCT FROM assets THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE='PT409'; END IF;
  END IF;
  RETURN source;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) RENAME TO ucat_live_cast_presenter_assets_before_new_image_links;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets_before_new_image_links(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presenter_assets(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb; assets jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' IN ('trainer','content') THEN
    SELECT snapshot.assets INTO assets FROM public.ucat_live_cast_generation_images snapshot WHERE snapshot.session_id=p_session_id AND snapshot.generation=p_generation;
    RETURN assets;
  END IF;
  RETURN public.ucat_live_cast_presenter_assets_before_new_image_links(p_actor_user_id,p_session_id,p_generation);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) TO service_role;

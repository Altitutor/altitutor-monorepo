CREATE TABLE public.ucat_live_cast_lesson_file (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL,
  module_block_id uuid NOT NULL REFERENCES public.ucat_learning_module_blocks(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  file_hash text NOT NULL
);
ALTER TABLE public.ucat_live_cast_lesson_file ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_cast_lesson_file FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_live_cast_lesson_file_begin(p_actor_user_id uuid,p_session_id uuid,p_block_id uuid,p_module_block_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; selected_file public.files%ROWTYPE; projection jsonb; next_generation bigint;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id,p_session_id,'tutor');
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id=p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id,p_session_id,'tutor');
  IF live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE='PT409'; END IF;
  SELECT file.* INTO selected_file FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id=block.resource_id AND module.kind='lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks placement ON placement.id=p_module_block_id AND placement.learning_module_id=module.id AND placement.block_type='file' AND placement.deleted_at IS NULL
  JOIN public.files file ON file.id=placement.file_id AND file.deleted_at IS NULL AND file.storage_provider='supabase' AND file.bucket IS NOT NULL AND file.storage_path IS NOT NULL AND file.storage_path<>''
  WHERE block.id=p_block_id AND block.session_id=p_session_id AND block.resource_kind='learning-module'
    AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous WHERE previous.learning_module_id=module.id AND previous.deleted_at IS NULL AND (previous.index,previous.id)<(placement.index,placement.id) ORDER BY previous.index DESC,previous.id DESC LIMIT 1),'') NOT IN ('question','question_stem');
  IF selected_file.id IS NULL THEN RAISE EXCEPTION 'Lesson file unavailable' USING ERRCODE='PT409'; END IF;
  projection := jsonb_build_object('stem','','prompt','','options','[]'::jsonb,'stemRich',NULL,'promptRich',NULL,'optionsRich','[]'::jsonb);
  INSERT INTO public.ucat_live_cast_state(session_id,generation,block_id,session_revision,presenter_user_id,projection)
  VALUES (p_session_id,1,p_block_id,live.revision,p_actor_user_id,projection)
  ON CONFLICT (session_id) DO UPDATE SET generation=public.ucat_live_cast_state.generation+1,block_id=EXCLUDED.block_id,session_revision=EXCLUDED.session_revision,active=true,presenter_user_id=EXCLUDED.presenter_user_id,projection=EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_lesson_file(session_id,generation,module_block_id,file_id,file_hash)
  VALUES(p_session_id,next_generation,p_module_block_id,selected_file.id,md5(jsonb_build_array(selected_file.bucket,selected_file.storage_path,selected_file.mimetype,selected_file.filename)::text))
  ON CONFLICT (session_id) DO UPDATE SET generation=EXCLUDED.generation,module_block_id=EXCLUDED.module_block_id,file_id=EXCLUDED.file_id,file_hash=EXCLUDED.file_hash;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_lesson_file_begin(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_lesson_file_begin(uuid,uuid,uuid,uuid) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) RENAME TO ucat_live_cast_presented_source_without_lesson_file;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source_without_lesson_file(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presented_source(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE projection jsonb; cast_row public.ucat_live_cast_state%ROWTYPE; selected public.ucat_live_cast_lesson_file%ROWTYPE; current_file public.files%ROWTYPE;
BEGIN
  projection := public.ucat_live_cast_presenter_projection(p_actor_user_id,p_session_id,p_generation);
  SELECT * INTO cast_row FROM public.ucat_live_cast_state WHERE session_id=p_session_id AND generation=p_generation AND active;
  SELECT * INTO selected FROM public.ucat_live_cast_lesson_file WHERE session_id=p_session_id AND generation=p_generation;
  IF selected.file_id IS NULL THEN RETURN public.ucat_live_cast_presented_source_without_lesson_file(p_actor_user_id,p_session_id,p_generation); END IF;
  SELECT file.* INTO current_file FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id=block.resource_id AND module.kind='lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks placement ON placement.id=selected.module_block_id AND placement.learning_module_id=module.id AND placement.block_type='file' AND placement.deleted_at IS NULL AND placement.file_id=selected.file_id
  JOIN public.files file ON file.id=placement.file_id AND file.deleted_at IS NULL AND file.storage_provider='supabase' AND file.bucket IS NOT NULL AND file.storage_path IS NOT NULL AND file.storage_path<>''
  WHERE block.id=cast_row.block_id AND block.resource_kind='learning-module'
    AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous WHERE previous.learning_module_id=module.id AND previous.deleted_at IS NULL AND (previous.index,previous.id)<(placement.index,placement.id) ORDER BY previous.index DESC,previous.id DESC LIMIT 1),'') NOT IN ('question','question_stem');
  IF current_file.id IS NULL OR selected.file_hash IS DISTINCT FROM md5(jsonb_build_array(current_file.bucket,current_file.storage_path,current_file.mimetype,current_file.filename)::text) THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE='PT409'; END IF;
  RETURN jsonb_build_object('sessionId',cast_row.session_id,'blockId',cast_row.block_id,'revision',cast_row.session_revision,'generation',cast_row.generation,'sourceKind','file','itemId',selected.module_block_id,'moduleBlockId',selected.module_block_id,'fileId',selected.file_id,'filename',current_file.filename,'mimeType',current_file.mimetype,'optionIds','[]'::jsonb,'projection',projection);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) TO service_role;

CREATE FUNCTION public.ucat_live_cast_lesson_file_asset(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb; result jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' <> 'file' THEN RAISE EXCEPTION 'Lesson file unavailable' USING ERRCODE='PT409'; END IF;
  SELECT jsonb_build_object('fileId',id,'bucket',bucket,'path',storage_path) INTO result FROM public.files WHERE id=(source->>'fileId')::uuid;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_lesson_file_asset(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_lesson_file_asset(uuid,uuid,bigint) TO service_role;

ALTER FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) RENAME TO ucat_live_cast_presenter_assets_without_lesson_file;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets_without_lesson_file(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presenter_assets(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' = 'file' THEN RETURN '[]'::jsonb; END IF;
  RETURN public.ucat_live_cast_presenter_assets_without_lesson_file(p_actor_user_id,p_session_id,p_generation);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presenter_assets(uuid,uuid,bigint) TO service_role;

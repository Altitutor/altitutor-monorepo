CREATE OR REPLACE FUNCTION public.ucat_live_cast_lesson_file_begin(p_actor_user_id uuid,p_session_id uuid,p_block_id uuid,p_module_block_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; selected_file public.files%ROWTYPE; projection jsonb; next_generation bigint;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
  PERFORM public.ucat_live_media_actor(p_actor_user_id,p_session_id,'tutor');
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id=p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id,p_session_id,'tutor');
  IF live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE='PT409'; END IF;
  SELECT file.* INTO selected_file FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id=block.resource_id AND module.kind='lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks placement ON placement.id=p_module_block_id AND placement.learning_module_id=module.id AND placement.block_type='file' AND placement.deleted_at IS NULL
  JOIN public.files file ON file.id=placement.file_id AND file.deleted_at IS NULL AND file.storage_provider='supabase' AND file.bucket IS NOT NULL AND file.storage_path IS NOT NULL AND file.storage_path<>''
  WHERE block.id=p_block_id AND block.session_id=p_session_id AND block.resource_kind='learning-module';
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

CREATE OR REPLACE FUNCTION public.ucat_live_cast_lesson_video_begin(p_actor_user_id uuid,p_session_id uuid,p_block_id uuid,p_module_block_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; placement public.ucat_learning_module_blocks%ROWTYPE; projection jsonb; next_generation bigint;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
  PERFORM public.ucat_live_media_actor(p_actor_user_id,p_session_id,'tutor');
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id=p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id,p_session_id,'tutor');
  IF live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE='PT409'; END IF;
  SELECT item.* INTO placement FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id=block.resource_id AND module.kind='lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks item ON item.id=p_module_block_id AND item.learning_module_id=module.id AND item.block_type='video' AND item.deleted_at IS NULL
  WHERE block.id=p_block_id AND block.session_id=p_session_id AND block.resource_kind='learning-module'
    AND jsonb_typeof(item.content->'url')='string' AND length(trim(item.content->>'url'))>0;
  IF placement.id IS NULL THEN RAISE EXCEPTION 'Lesson video unavailable' USING ERRCODE='PT409'; END IF;
  projection := jsonb_build_object('stem','','prompt','','options','[]'::jsonb,'stemRich',NULL,'promptRich',NULL,'optionsRich','[]'::jsonb);
  INSERT INTO public.ucat_live_cast_state(session_id,generation,block_id,session_revision,presenter_user_id,projection)
  VALUES (p_session_id,1,p_block_id,live.revision,p_actor_user_id,projection)
  ON CONFLICT (session_id) DO UPDATE SET generation=public.ucat_live_cast_state.generation+1,block_id=EXCLUDED.block_id,session_revision=EXCLUDED.session_revision,active=true,presenter_user_id=EXCLUDED.presenter_user_id,projection=EXCLUDED.projection
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_live_cast_lesson_video(session_id,generation,module_block_id,content_hash)
  VALUES(p_session_id,next_generation,p_module_block_id,md5(placement.content::text))
  ON CONFLICT (session_id) DO UPDATE SET generation=EXCLUDED.generation,module_block_id=EXCLUDED.module_block_id,content_hash=EXCLUDED.content_hash;
  RETURN next_generation;
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_presented_source_without_lesson_video(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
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
  WHERE block.id=cast_row.block_id AND block.resource_kind='learning-module';
  IF current_file.id IS NULL OR selected.file_hash IS DISTINCT FROM md5(jsonb_build_array(current_file.bucket,current_file.storage_path,current_file.mimetype,current_file.filename)::text) THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE='PT409'; END IF;
  RETURN jsonb_build_object('sessionId',cast_row.session_id,'blockId',cast_row.block_id,'revision',cast_row.session_revision,'generation',cast_row.generation,'sourceKind','file','itemId',selected.module_block_id,'moduleBlockId',selected.module_block_id,'fileId',selected.file_id,'filename',current_file.filename,'mimeType',current_file.mimetype,'optionIds','[]'::jsonb,'projection',projection);
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_presented_source_before_trainer_images(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE projection jsonb; cast_row public.ucat_live_cast_state%ROWTYPE; selected public.ucat_live_cast_lesson_video%ROWTYPE; placement public.ucat_learning_module_blocks%ROWTYPE;
BEGIN
  projection := public.ucat_live_cast_presenter_projection(p_actor_user_id,p_session_id,p_generation);
  SELECT * INTO cast_row FROM public.ucat_live_cast_state WHERE session_id=p_session_id AND generation=p_generation AND active;
  SELECT * INTO selected FROM public.ucat_live_cast_lesson_video WHERE session_id=p_session_id AND generation=p_generation;
  IF selected.module_block_id IS NULL THEN RETURN public.ucat_live_cast_presented_source_without_lesson_video(p_actor_user_id,p_session_id,p_generation); END IF;
  SELECT item.* INTO placement FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id=block.resource_id AND module.kind='lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks item ON item.id=selected.module_block_id AND item.learning_module_id=module.id AND item.block_type='video' AND item.deleted_at IS NULL AND md5(item.content::text)=selected.content_hash
  WHERE block.id=cast_row.block_id AND block.resource_kind='learning-module';
  IF placement.id IS NULL THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE='PT409'; END IF;
  RETURN jsonb_build_object('sessionId',cast_row.session_id,'blockId',cast_row.block_id,'revision',cast_row.session_revision,'generation',cast_row.generation,'sourceKind','video','itemId',selected.module_block_id,'moduleBlockId',selected.module_block_id,'videoUrl',placement.content->>'url','optionIds','[]'::jsonb,'projection',projection);
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_online_cast_present_media(
  p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_kind text
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; placement public.ucat_learning_module_blocks%ROWTYPE;
  selected_file public.files%ROWTYPE; next_generation bigint;
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('file', 'video') THEN RAISE EXCEPTION 'Media unavailable' USING ERRCODE = '22023'; END IF;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true
    OR live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT item.* INTO placement FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks item ON item.id = p_module_block_id AND item.learning_module_id = module.id
    AND item.deleted_at IS NULL AND item.block_type::text = p_kind
  WHERE block.id = p_block_id AND block.session_id = p_session_id AND block.resource_kind = 'learning-module';
  IF placement.id IS NULL THEN RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409'; END IF;
  IF p_kind = 'file' THEN
    SELECT * INTO selected_file FROM public.files WHERE id = placement.file_id AND deleted_at IS NULL
      AND storage_provider = 'supabase' AND bucket IS NOT NULL AND storage_path IS NOT NULL AND storage_path <> ''
      AND lower(mimetype) = 'application/pdf';
    IF selected_file.id IS NULL THEN RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409'; END IF;
  ELSIF jsonb_typeof(placement.content->'url') IS DISTINCT FROM 'string'
    OR placement.content->>'url' !~ '^https://((www\.)?youtube\.com/watch\?([^#]*&)?v=[A-Za-z0-9_-]{11}(&[^#]*)?(#.*)?|youtu\.be/[A-Za-z0-9_-]{11}([?#].*)?|(www\.)?vimeo\.com/[0-9]+([?#].*)?|player\.vimeo\.com/video/[0-9]+([?#].*)?)$' THEN
    RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO public.ucat_online_cast_state(session_id, generation, block_id, session_revision, presenter_user_id, question_id, projection, option_ids)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, p_module_block_id,
    jsonb_build_object('stem', '', 'prompt', '', 'options', '[]'::jsonb, 'stemRich', NULL, 'promptRich', NULL, 'optionsRich', '[]'::jsonb), '[]'::jsonb)
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_online_cast_state.generation + 1,
    block_id = EXCLUDED.block_id, session_revision = EXCLUDED.session_revision, presenter_user_id = EXCLUDED.presenter_user_id,
    question_id = EXCLUDED.question_id, active = true, projection = EXCLUDED.projection, option_ids = '[]'::jsonb, ink = '[]'::jsonb
  RETURNING generation INTO next_generation;
  INSERT INTO public.ucat_online_cast_lesson_media(session_id, generation, module_block_id, kind, source_content, file_id, file_metadata)
  VALUES (p_session_id, next_generation, p_module_block_id, p_kind, COALESCE(placement.content, '{}'::jsonb), selected_file.id,
    CASE WHEN selected_file.id IS NULL THEN NULL ELSE jsonb_build_array(selected_file.bucket, selected_file.storage_path, selected_file.mimetype, selected_file.filename) END)
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, module_block_id = EXCLUDED.module_block_id,
    kind = EXCLUDED.kind, source_content = EXCLUDED.source_content, file_id = EXCLUDED.file_id, file_metadata = EXCLUDED.file_metadata;
  RETURN next_generation;
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_online_cast_student_media(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb; selected public.ucat_online_cast_lesson_media%ROWTYPE;
  placement public.ucat_learning_module_blocks%ROWTYPE; selected_file public.files%ROWTYPE;
BEGIN
  snapshot := public.ucat_online_cast_student_snapshot(p_actor_user_id, p_session_id);
  IF snapshot->>'status' IS DISTINCT FROM 'presented' OR (snapshot->>'generation')::bigint IS DISTINCT FROM p_generation THEN
    RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO selected FROM public.ucat_online_cast_lesson_media
    WHERE session_id = p_session_id AND generation = p_generation AND module_block_id::text = snapshot->>'questionId';
  IF selected.module_block_id IS NULL THEN RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409'; END IF;
  SELECT item.* INTO placement FROM public.ucat_live_session_blocks block
  JOIN public.ucat_learning_modules module ON module.id = block.resource_id AND module.kind = 'lesson' AND module.deleted_at IS NULL
  JOIN public.ucat_learning_module_blocks item ON item.id = selected.module_block_id AND item.learning_module_id = module.id
    AND item.deleted_at IS NULL AND item.block_type::text = selected.kind AND COALESCE(item.content, '{}'::jsonb) = selected.source_content
  WHERE block.id::text = snapshot->>'blockId' AND block.session_id = p_session_id AND block.resource_kind = 'learning-module';
  IF placement.id IS NULL THEN RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409'; END IF;
  IF selected.kind = 'video' THEN
    RETURN jsonb_build_object('kind', 'video', 'url', placement.content->>'url');
  END IF;
  SELECT * INTO selected_file FROM public.files WHERE id = selected.file_id AND id = placement.file_id AND deleted_at IS NULL
    AND storage_provider = 'supabase' AND lower(mimetype) = 'application/pdf' AND bucket IS NOT NULL AND storage_path IS NOT NULL AND storage_path <> '';
  IF selected_file.id IS NULL OR selected.file_metadata IS DISTINCT FROM jsonb_build_array(selected_file.bucket, selected_file.storage_path, selected_file.mimetype, selected_file.filename) THEN
    RAISE EXCEPTION 'Media unavailable' USING ERRCODE = 'PT409';
  END IF;
  RETURN jsonb_build_object('kind', 'file', 'bucket', selected_file.bucket, 'path', selected_file.storage_path, 'filename', selected_file.filename);
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source_before_trainer_images(uuid, uuid, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source_without_lesson_video(uuid, uuid, bigint)
  FROM PUBLIC, anon, authenticated, service_role;

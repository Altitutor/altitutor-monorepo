CREATE TABLE public.ucat_online_cast_lesson_media (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL,
  module_block_id uuid NOT NULL REFERENCES public.ucat_learning_module_blocks(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('file', 'video')),
  source_content jsonb NOT NULL,
  file_id uuid REFERENCES public.files(id),
  file_metadata jsonb
);
ALTER TABLE public.ucat_online_cast_lesson_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_online_cast_lesson_media FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_online_cast_present_media(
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
  WHERE block.id = p_block_id AND block.session_id = p_session_id AND block.resource_kind = 'learning-module'
    AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous
      WHERE previous.learning_module_id = module.id AND previous.deleted_at IS NULL
        AND (previous.index, previous.id) < (item.index, item.id)
      ORDER BY previous.index DESC, previous.id DESC LIMIT 1), '') NOT IN ('question', 'question_stem');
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
REVOKE ALL ON FUNCTION public.ucat_online_cast_present_media(uuid,uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_present_media(uuid,uuid,uuid,uuid,text) TO service_role;

CREATE FUNCTION public.ucat_online_cast_student_media(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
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
  WHERE block.id::text = snapshot->>'blockId' AND block.session_id = p_session_id AND block.resource_kind = 'learning-module'
    AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous
      WHERE previous.learning_module_id = module.id AND previous.deleted_at IS NULL
        AND (previous.index, previous.id) < (item.index, item.id)
      ORDER BY previous.index DESC, previous.id DESC LIMIT 1), '') NOT IN ('question', 'question_stem');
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
REVOKE ALL ON FUNCTION public.ucat_online_cast_student_media(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_student_media(uuid,uuid,bigint) TO service_role;

CREATE FUNCTION public.ucat_online_cast_student_snapshot_with_media(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb; selected public.ucat_online_cast_lesson_media%ROWTYPE; media jsonb;
BEGIN
  snapshot := public.ucat_online_cast_student_snapshot(p_actor_user_id, p_session_id);
  IF snapshot->>'status' IS DISTINCT FROM 'presented' THEN RETURN snapshot; END IF;
  SELECT * INTO selected FROM public.ucat_online_cast_lesson_media
    WHERE session_id = p_session_id AND generation = (snapshot->>'generation')::bigint
      AND module_block_id::text = snapshot->>'questionId';
  IF selected.module_block_id IS NULL THEN RETURN snapshot; END IF;
  media := public.ucat_online_cast_student_media(p_actor_user_id, p_session_id, selected.generation);
  RETURN jsonb_build_object('status', 'media', 'generation', selected.generation,
    'blockId', snapshot->'blockId', 'revision', snapshot->'revision', 'itemId', selected.module_block_id,
    'kind', selected.kind, 'url', CASE WHEN selected.kind = 'video' THEN media->'url' ELSE NULL END);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_student_snapshot_with_media(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_student_snapshot_with_media(uuid,uuid) TO service_role;

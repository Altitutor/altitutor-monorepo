CREATE OR REPLACE FUNCTION public.ucat_live_cast_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  content jsonb; projection jsonb; next_generation bigint;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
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

CREATE OR REPLACE FUNCTION public.ucat_live_cast_module_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_question_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  content jsonb; projection jsonb; next_generation bigint;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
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

CREATE OR REPLACE FUNCTION public.ucat_live_cast_trainer_begin(p_actor_user_id uuid,p_session_id uuid,p_block_id uuid,p_module_block_id uuid,p_item_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE next_generation bigint; assets jsonb;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
  next_generation := public.ucat_live_cast_trainer_begin_before_new_image_links(p_actor_user_id,p_session_id,p_block_id,p_module_block_id,p_item_id);
  SELECT public.ucat_live_cast_trainer_image_assets(p_item_id,state.projection->'stemRich') INTO assets FROM public.ucat_live_cast_state state WHERE state.session_id=p_session_id AND state.generation=next_generation;
  INSERT INTO public.ucat_live_cast_generation_images(session_id,generation,assets) VALUES(p_session_id,next_generation,assets)
  ON CONFLICT(session_id) DO UPDATE SET generation=EXCLUDED.generation,assets=EXCLUDED.assets;
  RETURN next_generation;
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_lesson_text_begin(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; placement public.ucat_learning_module_blocks%ROWTYPE; body jsonb; projection jsonb; next_generation bigint; assets jsonb;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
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
    AND jsonb_typeof(item.content->'url')='string' AND length(trim(item.content->>'url'))>0
    AND COALESCE((SELECT previous.block_type::text FROM public.ucat_learning_module_blocks previous WHERE previous.learning_module_id=module.id AND previous.deleted_at IS NULL AND (previous.index,previous.id)<(item.index,item.id) ORDER BY previous.index DESC,previous.id DESC LIMIT 1),'') NOT IN ('question','question_stem');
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

CREATE OR REPLACE FUNCTION public.ucat_live_cast_presenter_projection(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE cast_row public.ucat_live_cast_state%ROWTYPE;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  SELECT state.* INTO cast_row FROM public.ucat_live_cast_state state
  JOIN public.ucat_live_sessions live ON live.session_id = state.session_id AND live.ended_at IS NULL
    AND live.active_block_id = state.block_id AND live.revision = state.session_revision
  WHERE state.session_id = p_session_id AND state.generation = p_generation AND state.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  IF cast_row.presenter_user_id IS DISTINCT FROM p_actor_user_id THEN
    RAISE EXCEPTION 'Not the cast presenter' USING ERRCODE = '42501';
  END IF;
  RETURN cast_row.projection;
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_projection(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE cast_row public.ucat_live_cast_state%ROWTYPE;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'student') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'student');
  SELECT state.* INTO cast_row FROM public.ucat_live_cast_state state
  JOIN public.ucat_live_sessions live ON live.session_id = state.session_id AND live.ended_at IS NULL AND live.active_block_id = state.block_id AND live.revision = state.session_revision
  WHERE state.session_id = p_session_id AND state.generation = p_generation AND state.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409'; END IF;
  PERFORM public.ucat_live_media_actor(cast_row.presenter_user_id, p_session_id, 'tutor');
  RETURN cast_row.projection;
END;
$$;

CREATE OR REPLACE FUNCTION public.ucat_live_cast_trainer_begin_before_new_image_links(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_item_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE; item public.ucat_skill_trainer_items%ROWTYPE;
  trainer_key text; stem jsonb; prompt text; answers jsonb := '[]'::jsonb; answer_ids jsonb := '[]'::jsonb; projection jsonb; next_generation bigint;
BEGIN
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cast unavailable for this session' USING ERRCODE = 'PT409';
  END IF;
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
    IF prompt IS NULL OR btrim(prompt) = '' THEN
      IF jsonb_typeof(item.content->'button_sequence') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409';
      END IF;
      IF jsonb_array_length(item.content->'button_sequence') = 0 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(item.content->'button_sequence') AS key(value)
        WHERE jsonb_typeof(key.value) IS DISTINCT FROM 'string'
          OR key.value #>> '{}' NOT IN ('0','1','2','3','4','5','6','7','8','9','.','+','-','×','÷','M+','M-','MR','MC','MRC','√','%','±','C','CE','←')
      ) THEN
        RAISE EXCEPTION 'Trainer item unavailable' USING ERRCODE = 'PT409';
      END IF;
      SELECT string_agg(key.value #>> '{}', ' ' ORDER BY key.ordinality) INTO prompt
      FROM jsonb_array_elements(item.content->'button_sequence') WITH ORDINALITY AS key(value, ordinality);
    END IF;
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

REVOKE ALL ON FUNCTION public.ucat_live_cast_trainer_begin_before_new_image_links(uuid, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

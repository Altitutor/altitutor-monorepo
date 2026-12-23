CREATE TABLE public.ucat_live_cast_question (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL,
  question_id uuid NOT NULL REFERENCES public.ucat_questions(id) ON DELETE CASCADE
);
ALTER TABLE public.ucat_live_cast_question ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_cast_question FROM PUBLIC, anon, authenticated, service_role;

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
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE id = p_block_id AND session_id = p_session_id AND resource_kind IN ('question', 'stem');
  IF NOT FOUND THEN RAISE EXCEPTION 'This block cannot be cast' USING ERRCODE = 'PT409'; END IF;
  SELECT public.ucat_question_content_snapshot(question.id) INTO content
  FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE question.id = p_question_id AND question.deleted_at IS NULL AND stem.deleted_at IS NULL
    AND ((block.resource_kind = 'question' AND question.id = block.resource_id)
      OR (block.resource_kind = 'stem' AND question.question_stem_id = block.resource_id));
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
  INSERT INTO public.ucat_live_cast_question (session_id, generation, question_id)
  VALUES (p_session_id, next_generation, p_question_id)
  ON CONFLICT (session_id) DO UPDATE SET generation = EXCLUDED.generation, question_id = EXCLUDED.question_id;
  RETURN next_generation;
END;
$$;

CREATE FUNCTION public.ucat_live_cast_presenter_assets(p_actor_user_id uuid, p_session_id uuid, p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE projection jsonb; selected_question uuid; assets jsonb; total integer; valid integer;
BEGIN
  projection := public.ucat_live_cast_presenter_projection(p_actor_user_id, p_session_id, p_generation);
  SELECT question_id INTO selected_question FROM public.ucat_live_cast_question
  WHERE session_id = p_session_id AND generation = p_generation;
  IF selected_question IS NULL THEN RAISE EXCEPTION 'Cast assets are unavailable' USING ERRCODE = 'PT409'; END IF;

  WITH option_order AS (
    SELECT option.id, row_number() OVER (ORDER BY option.index, option.id) AS position
    FROM public.question_answer_options option
    WHERE option.question_id = selected_question AND option.deleted_at IS NULL
  ), images AS (
    SELECT 'stem'::text AS area, NULL::bigint AS position, image AS node
    FROM jsonb_path_query(projection->'stemRich', '$.** ? (@.type == "image")') image
    UNION ALL
    SELECT 'question', NULL::bigint, image
    FROM jsonb_path_query(projection->'promptRich', '$.** ? (@.type == "image")') image
    UNION ALL
    SELECT 'option', option.ordinality, image
    FROM jsonb_array_elements(projection->'optionsRich') WITH ORDINALITY option(document, ordinality)
    CROSS JOIN LATERAL jsonb_path_query(option.document, '$.** ? (@.type == "image")') image
  ), resolved AS (
    SELECT images.node, file.id, file.storage_path
    FROM images
    LEFT JOIN public.files file ON file.id::text = images.node->'attrs'->>'fileId'
      AND file.bucket = 'ucat-images' AND file.storage_provider = 'supabase'
      AND file.deleted_at IS NULL AND file.mimetype LIKE 'image/%'
      AND file.storage_path IS NOT NULL AND file.storage_path <> ''
      AND (
        (images.area = 'stem' AND EXISTS (
          SELECT 1 FROM public.ucat_questions question JOIN public.question_stems_files link ON link.question_stem_id = question.question_stem_id
          WHERE question.id = selected_question AND link.file_id = file.id
        )) OR (images.area = 'question' AND EXISTS (
          SELECT 1 FROM public.questions_files link WHERE link.question_id = selected_question AND link.file_id = file.id
        )) OR (images.area = 'option' AND EXISTS (
          SELECT 1 FROM option_order option JOIN public.answer_option_files link ON link.answer_option_id = option.id
          WHERE option.position = images.position AND link.file_id = file.id AND link.usage = 'option_text'
        ))
      )
  )
  SELECT count(*), count(id), COALESCE(jsonb_agg(DISTINCT jsonb_build_object('fileId', id, 'path', storage_path) ORDER BY jsonb_build_object('fileId', id, 'path', storage_path)) FILTER (WHERE id IS NOT NULL), '[]'::jsonb)
  INTO total, valid, assets FROM resolved;
  IF total <> valid THEN RAISE EXCEPTION 'Cast image reference is unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN assets;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presenter_assets(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presenter_assets(uuid, uuid, bigint) TO service_role;

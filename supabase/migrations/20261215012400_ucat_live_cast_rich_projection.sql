CREATE FUNCTION public.ucat_live_cast_rich_document(p_node jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE kind text; result jsonb; attrs jsonb; children jsonb; marks jsonb;
BEGIN
  IF jsonb_typeof(p_node) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  kind := p_node->>'type';
  IF kind IS NULL OR kind NOT IN ('doc', 'paragraph', 'heading', 'text', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak', 'horizontalRule', 'table', 'tableRow', 'tableCell', 'tableHeader', 'image', 'inlineMath', 'blockMath') THEN RETURN NULL; END IF;
  result := jsonb_build_object('type', kind);
  IF kind = 'text' AND jsonb_typeof(p_node->'text') = 'string' THEN
    result := result || jsonb_build_object('text', p_node->'text');
    IF jsonb_typeof(p_node->'marks') = 'array' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object('type', mark.value->>'type') ORDER BY mark.ordinality), '[]'::jsonb) INTO marks
      FROM jsonb_array_elements(p_node->'marks') WITH ORDINALITY mark(value, ordinality)
      WHERE mark.value->>'type' IN ('bold', 'italic', 'underline', 'strike', 'code', 'superscript', 'subscript');
      IF jsonb_array_length(marks) > 0 THEN result := result || jsonb_build_object('marks', marks); END IF;
    END IF;
  END IF;
  IF jsonb_typeof(p_node->'attrs') = 'object' THEN
    SELECT COALESCE(jsonb_object_agg(attr.key, attr.value), '{}'::jsonb) INTO attrs
    FROM jsonb_each(p_node->'attrs') attr
    WHERE (kind = 'heading' AND attr.key = 'level' AND jsonb_typeof(attr.value) = 'number')
       OR (kind = 'image' AND attr.key IN ('src', 'fileId', 'alt', 'title') AND jsonb_typeof(attr.value) = 'string')
       OR (kind IN ('inlineMath', 'blockMath') AND attr.key = 'latex' AND jsonb_typeof(attr.value) = 'string')
       OR (kind IN ('tableCell', 'tableHeader') AND attr.key IN ('colspan', 'rowspan') AND jsonb_typeof(attr.value) = 'number');
    IF attrs <> '{}'::jsonb THEN result := result || jsonb_build_object('attrs', attrs); END IF;
  END IF;
  IF jsonb_typeof(p_node->'content') = 'array' THEN
    SELECT COALESCE(jsonb_agg(child.value ORDER BY source.ordinality) FILTER (WHERE child.value IS NOT NULL), '[]'::jsonb) INTO children
    FROM jsonb_array_elements(p_node->'content') WITH ORDINALITY source(value, ordinality)
    CROSS JOIN LATERAL (SELECT public.ucat_live_cast_rich_document(source.value) AS value) child;
    result := result || jsonb_build_object('content', children);
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_rich_document(jsonb) FROM PUBLIC, anon, authenticated;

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
  RETURN next_generation;
END;
$$;

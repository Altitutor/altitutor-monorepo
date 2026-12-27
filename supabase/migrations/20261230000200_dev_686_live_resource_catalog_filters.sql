-- Apply live picker filters before taking the bounded catalog page.
CREATE FUNCTION public.ucat_live_resource_catalog_page(
  p_actor_user_id uuid, p_session_id uuid, p_kind text, p_search text, p_offset integer, p_limit integer, p_filters jsonb
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_search text := public.normalize_ucat_catalog_text(left(p_search, 200));
  v_result jsonb;
  v_sections text[] := ARRAY(SELECT jsonb_array_elements_text(p_filters->'section_id'));
  v_set_sections text[] := ARRAY(SELECT jsonb_array_elements_text(p_filters->'section'));
  v_categories text[] := ARRAY(SELECT jsonb_array_elements_text(p_filters->'question_stem_category_id'));
  v_tags uuid[] := ARRAY(SELECT jsonb_array_elements_text(p_filters->'question_tag_id')::uuid);
  v_visibility text[] := ARRAY(
    SELECT value FROM jsonb_array_elements_text(p_filters->'visibility') WHERE value IN ('public', 'private')
  );
  v_in_pool boolean := COALESCE(p_filters->'visibility' ? '__ucat_practice_pool__', false);
  v_outside_pool boolean := COALESCE(p_filters->'visibility' ? '__ucat_not_in_practice_pool__', false);
  v_set_ids uuid[] := ARRAY(
    SELECT value::uuid FROM jsonb_array_elements_text(p_filters->'question_set_id') WHERE value <> '__ucat_not_in_set__'
  );
  v_without_set boolean := COALESCE(p_filters->'question_set_id' ? '__ucat_not_in_set__', false);
  v_mock_ids uuid[] := ARRAY(
    SELECT value::uuid FROM jsonb_array_elements_text(p_filters->'ucat_mock_id') WHERE value <> '__ucat_not_in_mock__'
  );
  v_without_mock boolean := COALESCE(p_filters->'ucat_mock_id' ? '__ucat_not_in_mock__', false);
  v_question_min numeric := (p_filters #>> '{question_count_min,0}')::numeric;
  v_question_max numeric := (p_filters #>> '{question_count_max,0}')::numeric;
  v_stem_min numeric := (p_filters #>> '{stem_count_min,0}')::numeric;
  v_stem_max numeric := (p_filters #>> '{stem_count_max,0}')::numeric;
  v_time_min numeric := (p_filters #>> '{time_limit_min,0}')::numeric;
  v_time_max numeric := (p_filters #>> '{time_limit_max,0}')::numeric;
  v_untimed boolean := COALESCE(p_filters->'time_limit' ? '__null__', false);
  v_pattern text := '%' || replace(replace(replace(v_search, '!', '!!'), '%', '!%'), '_', '!_') || '%';
BEGIN
  PERFORM public.ucat_live_resource_catalog_access(p_actor_user_id, p_session_id);
  IF p_kind IS NULL OR p_kind NOT IN ('lesson', 'learning-module', 'skill-trainer', 'questions', 'set', 'mock')
    OR p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid resource catalog request' USING ERRCODE = '22023';
  END IF;

  WITH matching_stems AS NOT MATERIALIZED (
    SELECT stem.id, projection.stem_search_text, projection.question_search_text,
      projection.answer_option_search_text, projection.tag_ids
    FROM public.question_stems stem
    LEFT JOIN public.ucat_question_catalog_projection projection ON projection.stem_id = stem.id
    WHERE p_kind = 'questions' AND stem.status = 'published' AND stem.deleted_at IS NULL
      AND (cardinality(v_sections) = 0 OR stem.section_id::text = ANY(v_sections))
      AND (cardinality(v_categories) = 0
        OR COALESCE(stem.question_stem_category_id::text, '__ucat_no_category__') = ANY(v_categories))
      AND (cardinality(v_visibility) = 0 OR stem.access_scope::text = ANY(v_visibility))
      AND (v_in_pool = v_outside_pool OR COALESCE(projection.is_available_in_question_pool, false) = v_in_pool)
      AND ((cardinality(v_set_ids) = 0 AND NOT v_without_set)
        OR projection.set_ids && v_set_ids
        OR (v_without_set AND COALESCE(cardinality(projection.set_ids), 0) = 0))
      AND (v_question_min IS NULL OR COALESCE(projection.question_count, 0) >= v_question_min)
      AND (v_question_max IS NULL OR COALESCE(projection.question_count, 0) <= v_question_max)
  ), candidates(kind, id, ordering) AS (
    SELECT 'lesson', lesson.id, lower(lesson.name)
    FROM public.ucat_live_lessons lesson
    WHERE p_kind = 'lesson' AND (v_search = '' OR lower(lesson.name) LIKE v_pattern ESCAPE '!')
      AND NOT EXISTS (
        SELECT 1 FROM public.ucat_live_lesson_resources resource
        WHERE resource.lesson_id = lesson.id AND NOT public.ucat_live_resource_selectable(resource.resource_kind, resource.resource_id)
      )
    UNION ALL
    SELECT 'learning-module', module.id, lower(module.title)
    FROM public.ucat_learning_modules module
    WHERE p_kind = 'learning-module' AND module.kind = 'lesson'
      AND module.status = 'published' AND module.deleted_at IS NULL
      AND (cardinality(v_sections) = 0 OR COALESCE(module.ucat_section_id::text, '__none__') = ANY(v_sections))
      AND (cardinality(v_visibility) = 0 OR module.access_scope::text = ANY(v_visibility))
      AND (v_search = '' OR lower(module.title) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'skill-trainer', trainer.id, lower(trainer.name)
    FROM public.ucat_skill_trainers trainer
    WHERE p_kind = 'skill-trainer' AND trainer.is_enabled
      AND (cardinality(v_sections) = 0 OR trainer.ucat_section_id::text = ANY(v_sections))
      AND (v_search = '' OR lower(trainer.name) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'set', resource.id, ''
    FROM public.question_sets resource
    JOIN public.ucat_sections section ON section.id = resource.section_id
    WHERE p_kind = 'set' AND resource.status = 'published' AND resource.deleted_at IS NULL
      AND (cardinality(v_visibility) = 0 OR resource.access_scope::text = ANY(v_visibility))
      AND (cardinality(v_set_sections) = 0 OR section.section_number::text = ANY(v_set_sections))
      AND ((cardinality(v_mock_ids) = 0 AND NOT v_without_mock)
        OR resource.mock_id = ANY(v_mock_ids)
        OR (v_without_mock AND resource.mock_id IS NULL))
      AND ((v_time_min IS NULL AND v_time_max IS NULL AND NOT v_untimed)
        OR (v_untimed AND COALESCE(resource.time_limit_seconds, 0) <= 0)
        OR (resource.time_limit_seconds > 0 AND (v_time_min IS NOT NULL OR v_time_max IS NOT NULL)
          AND (v_time_min IS NULL OR resource.time_limit_seconds >= v_time_min)
          AND (v_time_max IS NULL OR resource.time_limit_seconds <= v_time_max)))
      AND CASE WHEN v_stem_min IS NULL AND v_stem_max IS NULL THEN true ELSE (
        SELECT (v_stem_min IS NULL OR count(*) >= v_stem_min) AND (v_stem_max IS NULL OR count(*) <= v_stem_max)
        FROM public.question_stems_question_sets member WHERE member.question_set_id = resource.id
      ) END
      AND CASE WHEN v_question_min IS NULL AND v_question_max IS NULL THEN true ELSE (
        SELECT (v_question_min IS NULL OR count(*) >= v_question_min)
          AND (v_question_max IS NULL OR count(*) <= v_question_max)
        FROM public.question_stems_question_sets member
        JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id
        WHERE member.question_set_id = resource.id AND question.deleted_at IS NULL
      ) END
      AND (v_search = '' OR lower(public.ucat_question_set_catalog_name(resource.id)) LIKE v_pattern ESCAPE '!'
        OR lower(section.name) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'mock', resource.id, lower(resource.name)
    FROM public.ucat_mocks resource
    WHERE p_kind = 'mock' AND resource.status = 'published' AND resource.deleted_at IS NULL
      AND (cardinality(v_visibility) = 0 OR resource.access_scope::text = ANY(v_visibility))
      AND (v_search = '' OR lower(public.ucat_mock_catalog_name(resource.id)) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'stem', stem.id, stem.id::text || ':0'
    FROM matching_stems stem
    WHERE (cardinality(v_tags) = 0 OR stem.tag_ids && v_tags)
      AND (v_search = '' OR stem.stem_search_text LIKE v_pattern ESCAPE '!'
        OR stem.question_search_text LIKE v_pattern ESCAPE '!'
        OR stem.answer_option_search_text LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'question', question.id, stem.id::text || ':1'
    FROM public.ucat_questions question
    JOIN matching_stems stem ON stem.id = question.question_stem_id
    WHERE question.deleted_at IS NULL
      AND (cardinality(v_tags) = 0 OR (stem.tag_ids && v_tags AND EXISTS (
        SELECT 1 FROM public.questions_question_tags link
        WHERE link.question_id = question.id AND link.tag_id = ANY(v_tags)
      )))
      AND (v_search = '' OR stem.stem_search_text LIKE v_pattern ESCAPE '!'
        OR (stem.question_search_text LIKE v_pattern ESCAPE '!'
          AND public.normalize_ucat_catalog_text(public.extract_text_from_prosemirror_json(question.question_text))
            LIKE v_pattern ESCAPE '!')
        OR (stem.answer_option_search_text LIKE v_pattern ESCAPE '!' AND EXISTS (
          SELECT 1 FROM public.question_answer_options answer_option
          WHERE answer_option.question_id = question.id AND answer_option.deleted_at IS NULL
            AND public.normalize_ucat_catalog_text(public.extract_text_from_prosemirror_json(answer_option.answer_text))
              LIKE v_pattern ESCAPE '!'
        )))
  ), windowed AS (
    SELECT kind, id, ordering FROM candidates ORDER BY ordering, kind, id
    LIMIT (p_limit + 1) OFFSET p_offset
  ), page AS (
    SELECT kind, id, ordering FROM windowed ORDER BY ordering, kind, id LIMIT p_limit
  )
  SELECT jsonb_build_object(
    'hasMore', (SELECT count(*) > p_limit FROM windowed),
    'items', COALESCE(jsonb_agg(
      CASE WHEN page.kind = 'lesson' THEN jsonb_build_object(
        'id', lesson.id, 'kind', 'lesson', 'label', lesson.name,
        'resources', COALESCE((
          SELECT jsonb_agg(public.ucat_live_resource_metadata_item(resource.resource_kind, resource.resource_id) ORDER BY resource.position)
          FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = lesson.id
        ), '[]'::jsonb)
      ) ELSE public.ucat_live_resource_metadata_item(page.kind, page.id) END
      ORDER BY page.ordering, page.kind, page.id), '[]'::jsonb)
  )
  INTO v_result
  FROM page LEFT JOIN public.ucat_live_lessons lesson ON page.kind = 'lesson' AND lesson.id = page.id;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_resource_catalog_page(uuid, uuid, text, text, integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_resource_catalog_page(uuid, uuid, text, text, integer, integer, jsonb) TO service_role;

-- Keep already deployed callers working through the same catalog implementation.
CREATE OR REPLACE FUNCTION public.ucat_live_resource_catalog_page(
  p_actor_user_id uuid, p_session_id uuid, p_kind text, p_search text, p_offset integer, p_limit integer
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.ucat_live_resource_catalog_page(
    p_actor_user_id, p_session_id, p_kind, p_search, p_offset, p_limit, '{}'::jsonb
  );
$$;

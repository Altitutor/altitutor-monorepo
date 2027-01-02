-- Browse one resource type at a time and return metadata for explicit placements
-- independently. Teaching and session review never depend on a catalog search.
CREATE FUNCTION public.ucat_live_resource_catalog_access(p_actor_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff tutor
    WHERE tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL')
      AND CASE WHEN p_session_id IS NULL THEN (
        EXISTS (SELECT 1 FROM public.staff_subjects member
          JOIN public.subjects subject ON subject.id = member.subject_id
          WHERE member.staff_id = tutor.id AND subject.name = 'UCAT')
        OR EXISTS (SELECT 1 FROM public.classes_staff member
          JOIN public.classes class ON class.id = member.class_id
          JOIN public.subjects subject ON subject.id = class.subject_id
          WHERE member.staff_id = tutor.id AND member.unassigned_at IS NULL AND subject.name = 'UCAT')
      ) ELSE EXISTS (
        SELECT 1 FROM public.sessions_staff member
        JOIN public.sessions session ON session.id = member.session_id
        JOIN public.subjects subject ON subject.id = session.subject_id
        WHERE member.staff_id = tutor.id AND session.id = p_session_id AND subject.name = 'UCAT'
          AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
          AND NOT member.planned_absence
      ) END
  ) THEN
    RAISE EXCEPTION 'UCAT resource access required' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE FUNCTION public.ucat_live_resource_metadata_item(p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_label text;
  v_parent uuid;
  v_key text;
BEGIN
  CASE p_kind
    WHEN 'learning-module' THEN
      SELECT title INTO v_label FROM public.ucat_learning_modules WHERE id = p_id;
    WHEN 'skill-trainer' THEN
      SELECT name, key INTO v_label, v_key FROM public.ucat_skill_trainers WHERE id = p_id;
    WHEN 'set' THEN
      SELECT public.ucat_question_set_catalog_name(id) INTO v_label FROM public.question_sets WHERE id = p_id;
    WHEN 'mock' THEN
      SELECT public.ucat_mock_catalog_name(id) INTO v_label FROM public.ucat_mocks WHERE id = p_id;
    WHEN 'stem' THEN
      SELECT public.extract_text_from_prosemirror_json(stem_text) INTO v_label FROM public.question_stems WHERE id = p_id;
    WHEN 'question' THEN
      SELECT public.extract_text_from_prosemirror_json(question_text), question_stem_id
      INTO v_label, v_parent FROM public.ucat_questions WHERE id = p_id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN jsonb_build_object(
    'id', p_id, 'kind', p_kind, 'label', NULLIF(left(trim(v_label), 160), ''),
    'stemId', v_parent, 'trainerKey', v_key
  );
END;
$$;

CREATE FUNCTION public.ucat_live_resource_metadata(p_actor_user_id uuid, p_session_id uuid, p_resources jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_resource_catalog_access(p_actor_user_id, p_session_id);
  IF jsonb_typeof(p_resources) IS DISTINCT FROM 'array' OR jsonb_array_length(p_resources) > 100 THEN
    RAISE EXCEPTION 'Invalid resource lookup' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(public.ucat_live_resource_metadata_item(resource.kind, resource.id)), '[]'::jsonb)
    FROM jsonb_to_recordset(p_resources) AS resource(kind text, id uuid)
    WHERE public.ucat_live_resource_selectable(resource.kind, resource.id));
END;
$$;

CREATE FUNCTION public.ucat_live_resource_catalog_page(
  p_actor_user_id uuid, p_session_id uuid, p_kind text, p_search text, p_offset integer, p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_search text := public.normalize_ucat_catalog_text(left(p_search, 200));
  v_result jsonb;
  v_pattern text := '%' || replace(replace(replace(v_search, '!', '!!'), '%', '!%'), '_', '!_') || '%';
BEGIN
  PERFORM public.ucat_live_resource_catalog_access(p_actor_user_id, p_session_id);
  IF p_kind IS NULL OR p_kind NOT IN ('lesson', 'learning-module', 'skill-trainer', 'questions', 'set', 'mock')
    OR (p_kind = 'lesson' AND p_session_id IS NULL)
    OR p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid resource catalog request' USING ERRCODE = '22023';
  END IF;

  WITH candidates(kind, id, ordering) AS (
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
      AND (v_search = '' OR lower(module.title) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'skill-trainer', trainer.id, lower(trainer.name)
    FROM public.ucat_skill_trainers trainer
    WHERE p_kind = 'skill-trainer' AND trainer.is_enabled
      AND (v_search = '' OR lower(trainer.name) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'set', resource.id, ''
    FROM public.question_sets resource
    WHERE p_kind = 'set' AND resource.status = 'published' AND resource.deleted_at IS NULL
      AND (v_search = '' OR lower(public.ucat_question_set_catalog_name(resource.id)) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'mock', resource.id, lower(resource.name)
    FROM public.ucat_mocks resource
    WHERE p_kind = 'mock' AND resource.status = 'published' AND resource.deleted_at IS NULL
      AND (v_search = '' OR lower(public.ucat_mock_catalog_name(resource.id)) LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'stem', stem.id, stem.id::text || ':0'
    FROM public.question_stems stem
    LEFT JOIN public.ucat_question_catalog_projection projection ON projection.stem_id = stem.id
    WHERE p_kind = 'questions' AND stem.status = 'published' AND stem.deleted_at IS NULL
      AND (v_search = '' OR projection.stem_search_text LIKE v_pattern ESCAPE '!'
        OR projection.question_search_text LIKE v_pattern ESCAPE '!')
    UNION ALL
    SELECT 'question', question.id, stem.id::text || ':1'
    FROM public.ucat_questions question
    JOIN public.question_stems stem ON stem.id = question.question_stem_id
    LEFT JOIN public.ucat_question_catalog_projection projection ON projection.stem_id = stem.id
    WHERE p_kind = 'questions' AND stem.status = 'published' AND stem.deleted_at IS NULL AND question.deleted_at IS NULL
      AND (v_search = '' OR projection.stem_search_text LIKE v_pattern ESCAPE '!'
        OR (projection.question_search_text LIKE v_pattern ESCAPE '!'
          AND public.normalize_ucat_catalog_text(public.extract_text_from_prosemirror_json(question.question_text))
            LIKE v_pattern ESCAPE '!'))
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

REVOKE ALL ON FUNCTION public.ucat_live_resource_catalog_access(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ucat_live_resource_metadata_item(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ucat_live_resource_metadata(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ucat_live_resource_catalog_page(uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_resource_metadata(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.ucat_live_resource_catalog_page(uuid, uuid, text, text, integer, integer) TO service_role;

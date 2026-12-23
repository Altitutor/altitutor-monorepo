CREATE OR REPLACE FUNCTION public.ucat_live_session_catalog(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
      AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
      AND NOT assignment.planned_absence
  ) THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'lessons', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', lesson.id, 'name', lesson.name,
      'resources', COALESCE((SELECT jsonb_agg(jsonb_build_object('resource_kind', resource.resource_kind,
        'resource_id', resource.resource_id,
        'question_text', CASE WHEN resource.resource_kind = 'question' THEN (SELECT question.question_text FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id WHERE question.id = resource.resource_id AND question.deleted_at IS NULL AND stem.status = 'published' AND stem.deleted_at IS NULL) END) ORDER BY resource.position)
        FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = lesson.id), '[]'::jsonb)) ORDER BY lesson.name, lesson.id)
      FROM public.ucat_live_lessons lesson WHERE NOT EXISTS (SELECT 1 FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = lesson.id AND NOT public.ucat_live_resource_selectable(resource.resource_kind, resource.resource_id))), '[]'::jsonb),
    'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'name', public.ucat_question_set_catalog_name(item.id)) ORDER BY item.id)
      FROM public.question_sets item WHERE item.status = 'published' AND item.deleted_at IS NULL), '[]'::jsonb),
    'mocks', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'name', public.ucat_mock_catalog_name(item.id)) ORDER BY item.name, item.id)
      FROM public.ucat_mocks item WHERE item.status = 'published' AND item.deleted_at IS NULL), '[]'::jsonb),
    'modules', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'name', item.title) ORDER BY item.title, item.id)
      FROM public.ucat_learning_modules item WHERE item.kind = 'lesson' AND item.status = 'published' AND item.deleted_at IS NULL), '[]'::jsonb),
    'trainers', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'name', item.name, 'key', item.key) ORDER BY item.sort_order, item.id)
      FROM public.ucat_skill_trainers item WHERE item.is_enabled), '[]'::jsonb),
    'questions', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', question.id, 'name', question.question_text) ORDER BY question.id)
      FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
      WHERE question.deleted_at IS NULL AND stem.status = 'published' AND stem.deleted_at IS NULL), '[]'::jsonb),
    'stems', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'name', item.stem_text) ORDER BY item.id)
      FROM public.question_stems item WHERE item.status = 'published' AND item.deleted_at IS NULL), '[]'::jsonb)
  );
END;
$$;

CREATE TABLE public.ucat_live_legacy_session_archive (
  session_id uuid PRIMARY KEY REFERENCES public.sessions(id) ON DELETE CASCADE
);
INSERT INTO public.ucat_live_legacy_session_archive (session_id)
SELECT session.id FROM public.sessions session
JOIN public.subjects subject ON subject.id = session.subject_id
WHERE subject.name = 'UCAT' AND (
  session.end_at < now()
  OR EXISTS (SELECT 1 FROM public.ucat_sessions_resources resource WHERE resource.session_id = session.id)
);
ALTER TABLE public.ucat_live_legacy_session_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_legacy_session_archive FROM PUBLIC, anon, authenticated;

CREATE VIEW public.vstudent_ucat_live_legacy_session_archive
WITH (security_invoker = false, security_barrier = true) AS
SELECT archive.session_id FROM public.ucat_live_legacy_session_archive archive
JOIN public.vstudent_operational_sessions session ON session.session_id = archive.session_id;
REVOKE ALL ON public.vstudent_ucat_live_legacy_session_archive FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_legacy_session_archive TO authenticated, service_role;

CREATE TABLE public.ucat_live_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ucat_live_lesson_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id uuid NOT NULL REFERENCES public.ucat_live_lessons(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  resource_kind text NOT NULL CHECK (resource_kind IN ('learning-module', 'question', 'stem', 'set', 'mock', 'skill-trainer')),
  resource_id uuid NOT NULL,
  UNIQUE (lesson_id, position)
);

CREATE TABLE public.ucat_live_session_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  lesson_id uuid REFERENCES public.ucat_live_lessons(id),
  resource_kind text CHECK (resource_kind IN ('learning-module', 'question', 'stem', 'set', 'mock', 'skill-trainer')),
  resource_id uuid,
  CHECK ((lesson_id IS NOT NULL AND resource_kind IS NULL AND resource_id IS NULL)
    OR (lesson_id IS NULL AND resource_kind IS NOT NULL AND resource_id IS NOT NULL)),
  UNIQUE (session_id, position)
);

CREATE TABLE public.ucat_live_sessions (
  session_id uuid PRIMARY KEY REFERENCES public.sessions(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  active_block_id uuid,
  revision integer NOT NULL DEFAULT 0
);

CREATE TABLE public.ucat_live_session_presence (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, staff_id)
);

CREATE TABLE public.ucat_live_session_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  resource_kind text NOT NULL CHECK (resource_kind IN ('learning-module', 'question', 'stem', 'set', 'mock', 'skill-trainer')),
  resource_id uuid NOT NULL,
  trainer_item_ids uuid[] NOT NULL DEFAULT '{}',
  visited_at timestamptz,
  UNIQUE (session_id, position)
);
ALTER TABLE public.ucat_live_sessions ADD CONSTRAINT ucat_live_sessions_active_block_fkey
  FOREIGN KEY (active_block_id) REFERENCES public.ucat_live_session_blocks(id) ON DELETE SET NULL;

ALTER TABLE public.ucat_live_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ucat_live_lesson_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ucat_live_session_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ucat_live_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ucat_live_session_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ucat_live_session_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_lessons, public.ucat_live_lesson_resources,
  public.ucat_live_session_attachments, public.ucat_live_sessions,
  public.ucat_live_session_presence, public.ucat_live_session_blocks FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_join(p_actor_user_id uuid, p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid;
BEGIN
  SELECT tutor.id INTO actor_id
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id
    AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT'
    AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
    AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence;
  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.ucat_live_session_presence (session_id, staff_id)
  VALUES (p_session_id, actor_id)
  ON CONFLICT (session_id, staff_id) DO UPDATE SET last_seen_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_join(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_leave(p_actor_user_id uuid, p_session_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.ucat_live_session_presence presence
  USING public.staff tutor
  WHERE presence.session_id = p_session_id AND presence.staff_id = tutor.id
    AND tutor.user_id = p_actor_user_id;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_leave(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_leave(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_resource_exists(p_kind text, p_resource_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_kind = 'learning-module' THEN EXISTS (SELECT 1 FROM public.ucat_learning_modules WHERE id = p_resource_id AND kind = 'lesson' AND deleted_at IS NULL)
    WHEN p_kind = 'question' THEN EXISTS (SELECT 1 FROM public.ucat_questions WHERE id = p_resource_id AND deleted_at IS NULL)
    WHEN p_kind = 'stem' THEN EXISTS (SELECT 1 FROM public.question_stems WHERE id = p_resource_id AND deleted_at IS NULL)
    WHEN p_kind = 'set' THEN EXISTS (SELECT 1 FROM public.question_sets WHERE id = p_resource_id AND deleted_at IS NULL)
    WHEN p_kind = 'mock' THEN EXISTS (SELECT 1 FROM public.ucat_mocks WHERE id = p_resource_id AND deleted_at IS NULL)
    WHEN p_kind = 'skill-trainer' THEN EXISTS (SELECT 1 FROM public.ucat_skill_trainers WHERE id = p_resource_id AND is_enabled)
    ELSE false
  END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_resource_exists(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_resource_exists(text, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_resource_selectable(p_kind text, p_resource_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_kind = 'learning-module' THEN EXISTS (SELECT 1 FROM public.ucat_learning_modules WHERE id = p_resource_id AND kind = 'lesson' AND status = 'published' AND deleted_at IS NULL)
    WHEN p_kind = 'question' THEN EXISTS (SELECT 1 FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id WHERE question.id = p_resource_id AND question.deleted_at IS NULL AND stem.status = 'published' AND stem.deleted_at IS NULL)
    WHEN p_kind = 'stem' THEN EXISTS (SELECT 1 FROM public.question_stems WHERE id = p_resource_id AND status = 'published' AND deleted_at IS NULL)
    WHEN p_kind = 'set' THEN EXISTS (SELECT 1 FROM public.question_sets WHERE id = p_resource_id AND status = 'published' AND deleted_at IS NULL)
    WHEN p_kind = 'mock' THEN EXISTS (SELECT 1 FROM public.ucat_mocks WHERE id = p_resource_id AND status = 'published' AND deleted_at IS NULL)
    WHEN p_kind = 'skill-trainer' THEN EXISTS (SELECT 1 FROM public.ucat_skill_trainers WHERE id = p_resource_id AND is_enabled)
    ELSE false
  END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_resource_selectable(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_resource_selectable(text, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_session_catalog(p_actor_user_id uuid, p_session_id uuid)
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
    'stems', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'name', item.stem_text) ORDER BY item.id)
      FROM public.question_stems item WHERE item.status = 'published' AND item.deleted_at IS NULL), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_session_catalog(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_session_catalog(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_session_trainer_preview(p_actor_user_id uuid, p_session_id uuid, p_trainer_id uuid)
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
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'content', item.content)
      ORDER BY item.updated_at DESC, item.id)
    FROM public.ucat_skill_trainer_items item
    JOIN public.ucat_skill_trainers trainer ON trainer.id = item.skill_trainer_id AND trainer.is_enabled
    WHERE item.skill_trainer_id = p_trainer_id AND item.approval_status = 'approved'
      AND item.is_active AND item.deleted_at IS NULL), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_session_trainer_preview(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_session_trainer_preview(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_block_trainer_preview(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE selection uuid[];
BEGIN
  SELECT block.trainer_item_ids INTO selection
  FROM public.ucat_live_session_blocks block
  JOIN public.sessions session ON session.id = block.session_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE block.id = p_block_id AND block.session_id = p_session_id AND block.resource_kind = 'skill-trainer'
    AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'content', item.content) ORDER BY selected.position)
    FROM unnest(selection) WITH ORDINALITY selected(id, position)
    JOIN public.ucat_skill_trainer_items item ON item.id = selected.id), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_block_trainer_preview(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_block_trainer_preview(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_session_question_preview(p_actor_user_id uuid, p_session_id uuid, p_kind text, p_resource_id uuid)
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
  IF p_kind NOT IN ('stem', 'question', 'set', 'mock') OR p_kind IS NULL THEN
    RAISE EXCEPTION 'Invalid preview resource' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'set' AND NOT EXISTS (SELECT 1 FROM public.question_sets item WHERE item.id = p_resource_id AND item.status = 'published' AND item.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Invalid preview resource' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'mock' AND NOT EXISTS (SELECT 1 FROM public.ucat_mocks item WHERE item.id = p_resource_id AND item.status = 'published' AND item.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Invalid preview resource' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'stem' AND NOT EXISTS (SELECT 1 FROM public.question_stems item WHERE item.id = p_resource_id AND item.status = 'published' AND item.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Invalid preview resource' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'question' AND NOT EXISTS (SELECT 1 FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id WHERE question.id = p_resource_id AND question.deleted_at IS NULL AND stem.status = 'published' AND stem.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Invalid preview resource' USING ERRCODE = '22023';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id', stem.id, 'section_id', stem.section_id, 'section_number', section.section_number,
    'section_name', section.name, 'display_columns', section.display_columns,
    'question_stem_category_id', stem.question_stem_category_id, 'category_name', category.name,
    'status', stem.status, 'access_scope', stem.access_scope, 'stem_text', stem.stem_text,
    'group_id', selected.group_id, 'group_label', selected.group_label,
    'questions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', question.id, 'question_text', question.question_text, 'answer_explanation', question.answer_explanation,
      'index', question.index, 'difficulty', question.difficulty, 'time_burden_seconds', question.time_burden_seconds,
      'response_type', question.response_type, 'answer_scheme', question.answer_scheme,
      'tags', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', tag.id, 'name', tag.name) ORDER BY tag.name)
        FROM public.questions_question_tags question_tag JOIN public.question_tags tag ON tag.id = question_tag.tag_id
        WHERE question_tag.question_id = question.id), '[]'::jsonb),
      'answer_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.id, 'answer_text', option.answer_text,
        'answer_explanation', option.answer_explanation, 'index', option.index, 'answer_key_value', option.answer_key_value)
        ORDER BY option.index, option.id) FROM public.question_answer_options option
        WHERE option.question_id = question.id AND option.deleted_at IS NULL), '[]'::jsonb)
    ) ORDER BY question.index, question.id) FROM public.ucat_questions question
      WHERE question.question_stem_id = stem.id AND question.deleted_at IS NULL AND (p_kind <> 'question' OR question.id = p_resource_id)), '[]'::jsonb)
  ) ORDER BY selected.group_order, selected.position, stem.id)
  FROM (
    SELECT p_resource_id AS id, 0 AS position, 0 AS group_order, NULL::uuid AS group_id, NULL::text AS group_label WHERE p_kind = 'stem'
    UNION ALL
    SELECT question.question_stem_id, 0, 0, NULL::uuid, NULL::text FROM public.ucat_questions question WHERE p_kind = 'question' AND question.id = p_resource_id
    UNION ALL
    SELECT member.question_stem_id, member.index, 0, NULL::uuid, NULL::text FROM public.question_stems_question_sets member
      WHERE p_kind = 'set' AND member.question_set_id = p_resource_id
    UNION ALL
    SELECT member.question_stem_id, member.index, section.section_number, component.id, section.name
      FROM public.question_sets component
      JOIN public.ucat_sections section ON section.id = component.section_id
      JOIN public.question_stems_question_sets member ON member.question_set_id = component.id
      WHERE p_kind = 'mock' AND component.mock_id = p_resource_id AND component.deleted_at IS NULL
  ) selected
  JOIN public.question_stems stem ON stem.id = selected.id AND stem.deleted_at IS NULL
  JOIN public.ucat_sections section ON section.id = stem.section_id
  LEFT JOIN public.question_stem_categories category ON category.id = stem.question_stem_category_id), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_session_question_preview(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_session_question_preview(uuid, uuid, text, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_session_module_preview(p_actor_user_id uuid, p_session_id uuid, p_module_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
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
  SELECT jsonb_build_object('title', module.title, 'description', module.description,
    'blocks', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', block.id, 'block_type', block.block_type,
      'require_completion_before_next', block.require_completion_before_next, 'content', block.content,
      'question_stem_id', COALESCE(block.question_stem_id, (SELECT question.question_stem_id FROM public.ucat_questions question WHERE question.id = block.question_id AND question.deleted_at IS NULL)), 'question_id', block.question_id,
      'file_id', block.file_id, 'skill_trainer_id', block.skill_trainer_id) ORDER BY block.index, block.id)
      FROM public.ucat_learning_module_blocks block WHERE block.learning_module_id = module.id AND block.deleted_at IS NULL), '[]'::jsonb))
  INTO result FROM public.ucat_learning_modules module
  WHERE module.id = p_module_id AND module.kind = 'lesson' AND module.status = 'published' AND module.deleted_at IS NULL;
  IF result IS NULL THEN RAISE EXCEPTION 'Invalid preview resource' USING ERRCODE = '22023'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_session_module_preview(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_session_module_preview(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_save_lesson(
  p_actor_user_id uuid, p_lesson_id uuid, p_expected_revision integer, p_name text, p_resources jsonb
) RETURNS TABLE (lesson_id uuid, revision integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  saved_id uuid;
  saved_revision integer;
  item jsonb;
  item_position integer := 0;
  selected_kind text;
  selected_resource uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff tutor
    WHERE tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND (
        EXISTS (SELECT 1 FROM public.staff_subjects subject_assignment
          JOIN public.subjects subject ON subject.id = subject_assignment.subject_id
          WHERE subject_assignment.staff_id = tutor.id AND subject.name = 'UCAT')
        OR EXISTS (SELECT 1 FROM public.classes_staff class_assignment
          JOIN public.classes class ON class.id = class_assignment.class_id
          JOIN public.subjects subject ON subject.id = class.subject_id
          WHERE class_assignment.staff_id = tutor.id AND class_assignment.unassigned_at IS NULL AND subject.name = 'UCAT')
      )
  ) THEN
    RAISE EXCEPTION 'UCAT tutor access required' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR btrim(p_name) = '' OR jsonb_typeof(p_resources) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid Lesson' USING ERRCODE = '22023';
  END IF;
  IF p_lesson_id IS NULL THEN
    IF p_expected_revision IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid Lesson' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.ucat_live_lessons (name) VALUES (btrim(p_name))
      RETURNING id, public.ucat_live_lessons.revision INTO saved_id, saved_revision;
  ELSE
    UPDATE public.ucat_live_lessons lesson SET name = btrim(p_name), revision = lesson.revision + 1, updated_at = now()
      WHERE lesson.id = p_lesson_id AND lesson.revision = p_expected_revision
      RETURNING lesson.id, lesson.revision INTO saved_id, saved_revision;
    IF saved_id IS NULL THEN
      RAISE EXCEPTION 'Lesson has changed' USING ERRCODE = 'PT409';
    END IF;
    DELETE FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = saved_id;
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_resources) LOOP
    selected_kind := item->>'resource_kind';
    selected_resource := NULLIF(item->>'resource_id', '')::uuid;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR NOT public.ucat_live_resource_exists(selected_kind, selected_resource) THEN
      RAISE EXCEPTION 'Invalid Lesson' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.ucat_live_lesson_resources (lesson_id, position, resource_kind, resource_id)
    VALUES (saved_id, item_position, selected_kind, selected_resource);
    item_position := item_position + 1;
  END LOOP;
  RETURN QUERY SELECT saved_id, saved_revision;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_save_lesson(uuid, uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_save_lesson(uuid, uuid, integer, text, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_replace_attachments(p_actor_user_id uuid, p_session_id uuid, p_attachments jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item jsonb;
  item_position integer := 0;
  selected_lesson uuid;
  selected_kind text;
  selected_resource uuid;
  resource_exists boolean;
  previous_attachments jsonb;
  previous_count integer;
  retained_count integer;
BEGIN
  PERFORM 1 FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
    AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
    AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence
  FOR UPDATE OF session;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id) THEN
    RAISE EXCEPTION 'Session already started' USING ERRCODE = 'PT409';
  END IF;
  IF jsonb_typeof(p_attachments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid session preparation' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('lesson_id', lesson_id, 'resource_kind', resource_kind, 'resource_id', resource_id)), '[]'::jsonb)
  INTO previous_attachments FROM public.ucat_live_session_attachments WHERE session_id = p_session_id;
  DELETE FROM public.ucat_live_session_attachments WHERE session_id = p_session_id;
  FOR item IN SELECT value FROM jsonb_array_elements(p_attachments) LOOP
    selected_lesson := NULLIF(item->>'lesson_id', '')::uuid;
    selected_kind := item->>'resource_kind';
    selected_resource := NULLIF(item->>'resource_id', '')::uuid;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT (
      (selected_lesson IS NOT NULL AND selected_kind IS NULL AND selected_resource IS NULL)
      OR (selected_lesson IS NULL AND selected_kind IS NOT NULL AND selected_resource IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'Invalid session preparation' USING ERRCODE = '22023';
    END IF;
    resource_exists := CASE WHEN selected_lesson IS NOT NULL
      THEN EXISTS (SELECT 1 FROM public.ucat_live_lessons lesson WHERE lesson.id = selected_lesson AND NOT EXISTS (SELECT 1 FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = lesson.id AND NOT public.ucat_live_resource_selectable(resource.resource_kind, resource.resource_id)))
      ELSE public.ucat_live_resource_selectable(selected_kind, selected_resource) END;
    IF NOT resource_exists THEN
      SELECT count(*) INTO previous_count FROM jsonb_array_elements(previous_attachments) previous
        WHERE previous->>'lesson_id' IS NOT DISTINCT FROM selected_lesson::text
          AND previous->>'resource_kind' IS NOT DISTINCT FROM selected_kind
          AND previous->>'resource_id' IS NOT DISTINCT FROM selected_resource::text;
      SELECT count(*) INTO retained_count FROM public.ucat_live_session_attachments existing
        WHERE existing.session_id = p_session_id AND existing.lesson_id IS NOT DISTINCT FROM selected_lesson
          AND existing.resource_kind IS NOT DISTINCT FROM selected_kind AND existing.resource_id IS NOT DISTINCT FROM selected_resource;
      IF retained_count >= previous_count THEN
        RAISE EXCEPTION 'Invalid session preparation' USING ERRCODE = '22023';
      END IF;
    END IF;
    INSERT INTO public.ucat_live_session_attachments (session_id, position, lesson_id, resource_kind, resource_id)
    VALUES (p_session_id, item_position, selected_lesson, selected_kind, selected_resource);
    item_position := item_position + 1;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_replace_attachments(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_replace_attachments(uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_start(p_actor_user_id uuid, p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id
    AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT'
    AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
    AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence
    AND EXISTS (
      SELECT 1 FROM public.ucat_live_session_presence presence
      WHERE presence.session_id = session.id AND presence.staff_id = tutor.id
        AND presence.last_seen_at > now() - interval '35 seconds'
    )
  FOR UPDATE OF session;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id) THEN
    RAISE EXCEPTION 'Session already started' USING ERRCODE = 'PT409';
  END IF;

  INSERT INTO public.ucat_live_sessions (session_id) VALUES (p_session_id);
  INSERT INTO public.ucat_live_session_blocks (session_id, position, resource_kind, resource_id, trainer_item_ids)
  SELECT p_session_id, (row_number() OVER (ORDER BY attachment.position, resource.position) - 1)::integer,
    resource.kind, resource.id, CASE WHEN resource.kind = 'skill-trainer' THEN ARRAY(
      SELECT item.id FROM public.ucat_skill_trainer_items item
      JOIN public.ucat_skill_trainers trainer ON trainer.id = item.skill_trainer_id AND trainer.is_enabled
      WHERE item.skill_trainer_id = resource.id AND item.approval_status = 'approved'
        AND item.is_active AND item.deleted_at IS NULL ORDER BY random()
    ) ELSE '{}'::uuid[] END
  FROM public.ucat_live_session_attachments attachment
  CROSS JOIN LATERAL (
    SELECT item.position, item.resource_kind AS kind, item.resource_id AS id
    FROM public.ucat_live_lesson_resources item WHERE item.lesson_id = attachment.lesson_id
    UNION ALL
    SELECT 0, attachment.resource_kind, attachment.resource_id WHERE attachment.lesson_id IS NULL
  ) resource
  WHERE attachment.session_id = p_session_id;
  UPDATE public.ucat_live_session_blocks SET visited_at = now()
  WHERE session_id = p_session_id AND position = 0;
  UPDATE public.ucat_live_sessions SET active_block_id = (
    SELECT id FROM public.ucat_live_session_blocks WHERE session_id = p_session_id AND position = 0
  ) WHERE session_id = p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_start(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_start(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_move(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_revision integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_revision integer;
  current_block_id uuid;
  session_ended_at timestamptz;
BEGIN
  SELECT live.revision, live.active_block_id, live.ended_at INTO current_revision, current_block_id, session_ended_at
  FROM public.ucat_live_sessions live
  JOIN public.sessions session ON session.id = live.session_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence
    AND EXISTS (SELECT 1 FROM public.ucat_live_session_presence presence
      WHERE presence.session_id = session.id AND presence.staff_id = tutor.id
        AND presence.last_seen_at > now() - interval '35 seconds')
  FOR UPDATE OF live;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  IF session_ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Session has ended' USING ERRCODE = 'PT409';
  END IF;
  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Session has changed' USING ERRCODE = 'PT409';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_session_blocks block WHERE block.id = p_block_id AND block.session_id = p_session_id) THEN
    RAISE EXCEPTION 'Invalid session block' USING ERRCODE = '22023';
  END IF;
  IF current_block_id IS DISTINCT FROM p_block_id THEN
    UPDATE public.ucat_live_session_blocks SET visited_at = COALESCE(visited_at, now()) WHERE id = p_block_id;
    UPDATE public.ucat_live_sessions SET active_block_id = p_block_id, revision = revision + 1 WHERE session_id = p_session_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_move(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_move(uuid, uuid, uuid, integer) TO service_role;

CREATE FUNCTION public.ucat_live_append_placement(p_actor_user_id uuid, p_session_id uuid, p_expected_revision integer, p_placement jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_revision integer;
  session_ended_at timestamptz;
  selected_lesson uuid;
  selected_kind text;
  selected_resource uuid;
  first_position integer;
BEGIN
  SELECT live.revision, live.ended_at INTO current_revision, session_ended_at
  FROM public.ucat_live_sessions live
  JOIN public.sessions session ON session.id = live.session_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence
    AND EXISTS (SELECT 1 FROM public.ucat_live_session_presence presence
      WHERE presence.session_id = session.id AND presence.staff_id = tutor.id
        AND presence.last_seen_at > now() - interval '35 seconds')
  FOR UPDATE OF live;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  IF session_ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Session has ended' USING ERRCODE = 'PT409';
  END IF;
  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Session has changed' USING ERRCODE = 'PT409';
  END IF;
  selected_lesson := NULLIF(p_placement->>'lesson_id', '')::uuid;
  selected_kind := p_placement->>'resource_kind';
  selected_resource := NULLIF(p_placement->>'resource_id', '')::uuid;
  IF jsonb_typeof(p_placement) IS DISTINCT FROM 'object' OR NOT (
    (selected_lesson IS NOT NULL AND selected_kind IS NULL AND selected_resource IS NULL)
    OR (selected_lesson IS NULL AND selected_kind IS NOT NULL AND selected_resource IS NOT NULL)
  ) OR NOT (CASE WHEN selected_lesson IS NOT NULL THEN EXISTS (
    SELECT 1 FROM public.ucat_live_lessons lesson WHERE lesson.id = selected_lesson
      AND NOT EXISTS (SELECT 1 FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = lesson.id
        AND NOT public.ucat_live_resource_selectable(resource.resource_kind, resource.resource_id)))
    ELSE public.ucat_live_resource_selectable(selected_kind, selected_resource) END)
  THEN
    RAISE EXCEPTION 'Invalid session placement' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(max(position) + 1, 0) INTO first_position FROM public.ucat_live_session_blocks WHERE session_id = p_session_id;
  INSERT INTO public.ucat_live_session_blocks (session_id, position, resource_kind, resource_id, trainer_item_ids)
  SELECT p_session_id, first_position + (row_number() OVER (ORDER BY resource.position) - 1)::integer,
    resource.kind, resource.id, CASE WHEN resource.kind = 'skill-trainer' THEN ARRAY(
      SELECT item.id FROM public.ucat_skill_trainer_items item
      JOIN public.ucat_skill_trainers trainer ON trainer.id = item.skill_trainer_id AND trainer.is_enabled
      WHERE item.skill_trainer_id = resource.id AND item.approval_status = 'approved'
        AND item.is_active AND item.deleted_at IS NULL ORDER BY random()
    ) ELSE '{}'::uuid[] END
  FROM (
    SELECT item.position, item.resource_kind AS kind, item.resource_id AS id FROM public.ucat_live_lesson_resources item WHERE item.lesson_id = selected_lesson
    UNION ALL SELECT 0, selected_kind, selected_resource WHERE selected_lesson IS NULL
  ) resource;
  UPDATE public.ucat_live_sessions SET revision = revision + 1 WHERE session_id = p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_append_placement(uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_append_placement(uuid, uuid, integer, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_reorder_blocks(p_actor_user_id uuid, p_session_id uuid, p_expected_revision integer, p_block_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_revision integer; session_ended_at timestamptz;
BEGIN
  SELECT live.revision, live.ended_at INTO current_revision, session_ended_at
  FROM public.ucat_live_sessions live
  JOIN public.sessions session ON session.id = live.session_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence
    AND EXISTS (SELECT 1 FROM public.ucat_live_session_presence presence
      WHERE presence.session_id = session.id AND presence.staff_id = tutor.id
        AND presence.last_seen_at > now() - interval '35 seconds')
  FOR UPDATE OF live;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  IF session_ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Session has ended' USING ERRCODE = 'PT409';
  END IF;
  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Session has changed' USING ERRCODE = 'PT409';
  END IF;
  IF p_block_ids IS NULL OR cardinality(p_block_ids) <> (SELECT count(DISTINCT id) FROM unnest(p_block_ids) id)
    OR EXISTS (SELECT 1 FROM unnest(p_block_ids) id WHERE NOT EXISTS (
      SELECT 1 FROM public.ucat_live_session_blocks block WHERE block.session_id = p_session_id AND block.id = id))
    OR EXISTS (SELECT 1 FROM public.ucat_live_session_blocks block WHERE block.session_id = p_session_id
      AND block.visited_at IS NOT NULL AND NOT block.id = ANY(p_block_ids))
    OR ARRAY(SELECT block.id FROM public.ucat_live_session_blocks block WHERE block.session_id = p_session_id
      AND block.visited_at IS NOT NULL ORDER BY block.position) IS DISTINCT FROM ARRAY(
      SELECT block.id FROM unnest(p_block_ids) WITH ORDINALITY ids(id, position)
      JOIN public.ucat_live_session_blocks block ON block.id = ids.id WHERE block.visited_at IS NOT NULL ORDER BY ids.position)
  THEN
    RAISE EXCEPTION 'Invalid session blocks' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_session_blocks SET position = position + 1000000 WHERE session_id = p_session_id;
  DELETE FROM public.ucat_live_session_blocks WHERE session_id = p_session_id AND NOT id = ANY(p_block_ids);
  UPDATE public.ucat_live_session_blocks block SET position = (ids.position - 1)::integer
  FROM unnest(p_block_ids) WITH ORDINALITY ids(id, position) WHERE block.id = ids.id AND block.session_id = p_session_id;
  UPDATE public.ucat_live_sessions SET revision = revision + 1 WHERE session_id = p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_reorder_blocks(uuid, uuid, integer, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_reorder_blocks(uuid, uuid, integer, uuid[]) TO service_role;

CREATE FUNCTION public.ucat_live_end(p_actor_user_id uuid, p_session_id uuid, p_expected_revision integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_revision integer; session_ended_at timestamptz;
BEGIN
  SELECT live.revision, live.ended_at INTO current_revision, session_ended_at
  FROM public.ucat_live_sessions live
  JOIN public.sessions session ON session.id = live.session_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence
    AND EXISTS (SELECT 1 FROM public.ucat_live_session_presence presence
      WHERE presence.session_id = session.id AND presence.staff_id = tutor.id
        AND presence.last_seen_at > now() - interval '35 seconds')
  FOR UPDATE OF live;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  IF session_ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Session has ended' USING ERRCODE = 'PT409';
  END IF;
  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Session has changed' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.ucat_live_sessions SET ended_at = now(), revision = revision + 1 WHERE session_id = p_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_end(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_end(uuid, uuid, integer) TO service_role;

CREATE VIEW public.vtutor_ucat_live_lessons
WITH (security_invoker = false, security_barrier = true) AS
SELECT lesson.id, lesson.name, lesson.revision, lesson.updated_at,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', resource.id, 'position', resource.position,
      'resource_kind', resource.resource_kind, 'resource_id', resource.resource_id
    ) ORDER BY resource.position)
    FROM public.ucat_live_lesson_resources resource WHERE resource.lesson_id = lesson.id
  ), '[]'::jsonb) AS resources
FROM public.ucat_live_lessons lesson
WHERE public.is_ucat_tutor();
REVOKE ALL ON public.vtutor_ucat_live_lessons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_lessons TO authenticated, service_role;

CREATE VIEW public.vtutor_ucat_live_session_attachments
WITH (security_invoker = false, security_barrier = true) AS
SELECT attachment.id, attachment.session_id, attachment.position, attachment.lesson_id,
  lesson.name AS lesson_name, attachment.resource_kind, attachment.resource_id,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', resource.id, 'position', resource.position,
      'resource_kind', resource.resource_kind, 'resource_id', resource.resource_id
    ) ORDER BY resource.position)
    FROM public.ucat_live_lesson_resources resource
    WHERE resource.lesson_id = attachment.lesson_id
  ), '[]'::jsonb) AS lesson_resources
FROM public.ucat_live_session_attachments attachment
JOIN public.vtutor_operational_sessions session ON session.session_id = attachment.session_id
LEFT JOIN public.ucat_live_lessons lesson ON lesson.id = attachment.lesson_id;
REVOKE ALL ON public.vtutor_ucat_live_session_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_session_attachments TO authenticated, service_role;

CREATE VIEW public.vtutor_ucat_live_session_state
WITH (security_invoker = false, security_barrier = true) AS
SELECT live.session_id, live.started_at, live.ended_at, live.active_block_id, live.revision
FROM public.ucat_live_sessions live
JOIN public.vtutor_operational_sessions session ON session.session_id = live.session_id;
REVOKE ALL ON public.vtutor_ucat_live_session_state FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_session_state TO authenticated, service_role;

CREATE VIEW public.vtutor_ucat_live_session_blocks
WITH (security_invoker = false, security_barrier = true) AS
SELECT block.id, block.session_id, block.position, block.resource_kind, block.resource_id, block.visited_at
FROM public.ucat_live_session_blocks block
JOIN public.vtutor_operational_sessions session ON session.session_id = block.session_id;
REVOKE ALL ON public.vtutor_ucat_live_session_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_session_blocks TO authenticated, service_role;

CREATE TABLE public.ucat_live_student_presence (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, student_id)
);
ALTER TABLE public.ucat_live_student_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_presence FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_student_join(p_actor_user_id uuid, p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid;
BEGIN
  SELECT student.id INTO actor_id
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_students assignment ON assignment.session_id = session.id
  JOIN public.students student ON student.id = assignment.student_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
    AND student.user_id = p_actor_user_id;
  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.ucat_live_student_presence (session_id, student_id)
  VALUES (p_session_id, actor_id)
  ON CONFLICT (session_id, student_id) DO UPDATE SET last_seen_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_join(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_leave(p_actor_user_id uuid, p_session_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.ucat_live_student_presence presence
  USING public.students student
  WHERE presence.session_id = p_session_id AND presence.student_id = student.id
    AND student.user_id = p_actor_user_id;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_leave(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_leave(uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_state(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE state jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_students assignment ON assignment.session_id = session.id
    JOIN public.students student ON student.id = assignment.student_id
    JOIN public.ucat_live_student_presence presence ON presence.session_id = session.id AND presence.student_id = student.id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE'
      AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
      AND student.user_id = p_actor_user_id AND presence.last_seen_at > now() - interval '35 seconds'
  ) THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object('started_at', live.started_at, 'ended_at', live.ended_at, 'active_block_id', live.active_block_id,
    'current_attempt', COALESCE((SELECT jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
      'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points,
      'score_pending', attempt.completed_at IS NULL AND attempt.current_score_responses IS DISTINCT FROM attempt.responses)
      FROM public.ucat_live_student_set_attempts attempt JOIN public.students student ON student.id = attempt.student_id
      WHERE attempt.block_id = live.active_block_id AND attempt.session_id = live.session_id AND student.user_id = p_actor_user_id),
      (SELECT jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', NULL,
        'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at,
        'score_points', attempt.score_points, 'total_points', attempt.total_points,
        'score_pending', attempt.completed_at IS NULL AND attempt.current_score_responses IS DISTINCT FROM attempt.responses,
        'direct_questions', true)
       FROM public.ucat_live_student_question_attempts attempt JOIN public.students student ON student.id = attempt.student_id
       WHERE attempt.block_id = live.active_block_id AND attempt.session_id = live.session_id AND student.user_id = p_actor_user_id AND attempt.module_block_id IS NULL)),
    'revision', live.revision, 'blocks', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', block.id, 'position', block.position, 'resource_kind', block.resource_kind,
      'resource_id', block.resource_id, 'visited_at', block.visited_at) ORDER BY block.position)
      FROM public.ucat_live_session_blocks block WHERE block.session_id = p_session_id), '[]'::jsonb))
  INTO state FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id;
  RETURN COALESCE(state, jsonb_build_object('started_at', NULL, 'ended_at', NULL, 'active_block_id', NULL, 'revision', 0, 'blocks', '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_state(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_state(uuid, uuid) TO service_role;

CREATE TABLE public.ucat_live_student_set_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  block_id uuid NOT NULL REFERENCES public.ucat_live_session_blocks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  question_set_id uuid NOT NULL REFERENCES public.question_sets(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz,
  completed_at timestamptz,
  score_points numeric,
  total_points numeric,
  current_score_points numeric,
  current_correct_count integer,
  current_score_responses jsonb,
  current_question_id uuid REFERENCES public.ucat_questions(id),
  responses jsonb NOT NULL DEFAULT '{}'::jsonb,
  marking_snapshot jsonb NOT NULL,
  set_content_snapshot jsonb NOT NULL,
  UNIQUE (block_id, student_id)
);
ALTER TABLE public.ucat_live_student_set_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_set_attempts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_student_start_set(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  attempt public.ucat_live_student_set_attempts%ROWTYPE; limit_seconds integer;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE session_id = p_session_id AND id = p_block_id AND resource_kind = 'set';
  IF NOT FOUND THEN RAISE EXCEPTION 'This block is not a set' USING ERRCODE = '22023'; END IF;
  SELECT student.id INTO actor_id FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
  WHERE student.user_id = p_actor_user_id FOR KEY SHARE OF assignment;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  limit_seconds := public.ucat_question_set_time_limit_seconds(block.resource_id);
  INSERT INTO public.ucat_live_student_set_attempts (session_id, block_id, student_id, question_set_id, deadline_at, marking_snapshot, set_content_snapshot)
  SELECT p_session_id, p_block_id, actor_id, block.resource_id,
    CASE WHEN limit_seconds IS NULL THEN NULL ELSE now() + make_interval(secs => limit_seconds) END,
    COALESCE(jsonb_agg(jsonb_build_object(
      'question_id', question.id, 'response_type', question.response_type, 'answer_scheme', question.answer_scheme,
      'section_name', section.name, 'content_snapshot', public.ucat_question_content_snapshot(question.id),
      'options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.id, 'index', option.index, 'answer_key_value', option.answer_key_value)
        ORDER BY option.index, option.id) FROM public.question_answer_options option
        WHERE option.question_id = question.id AND option.deleted_at IS NULL), '[]'::jsonb)
    ) ORDER BY member.index, question.index, question.id), '[]'::jsonb), public.ucat_question_set_content_snapshot(block.resource_id)
  FROM public.question_stems_question_sets member
  JOIN public.question_stems stem ON stem.id = member.question_stem_id AND stem.deleted_at IS NULL
  JOIN public.ucat_sections section ON section.id = stem.section_id
  JOIN public.ucat_questions question ON question.question_stem_id = stem.id AND question.deleted_at IS NULL
  WHERE member.question_set_id = block.resource_id
  ON CONFLICT (block_id, student_id) DO NOTHING;
  SELECT * INTO attempt FROM public.ucat_live_student_set_attempts WHERE block_id = p_block_id AND student_id = actor_id;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_start_set(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_start_set(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_set_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT attempt.marking_snapshot INTO snapshot
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_live_student_set_attempts attempt ON attempt.block_id = block.id AND attempt.session_id = live.session_id
  JOIN public.students student ON student.id = attempt.student_id
  WHERE live.session_id = p_session_id AND live.ended_at IS NULL AND block.id = p_block_id
    AND block.resource_kind = 'set' AND student.user_id = p_actor_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This set is not active or started' USING ERRCODE = 'PT409'; END IF;
  RETURN COALESCE((WITH frozen AS (
    SELECT question.value->'content_snapshot' AS content, question.ordinality AS position
    FROM jsonb_array_elements(snapshot) WITH ORDINALITY question(value, ordinality)
  ), stems AS (
    SELECT content->'stem' AS stem, min(position) AS position FROM frozen GROUP BY content->'stem'
  ) SELECT jsonb_agg(jsonb_build_object(
    'id', stems.stem->>'id', 'stem_text', stems.stem->'stemText', 'section_name', stems.stem->>'sectionName',
    'display_columns', stems.stem->'sectionDisplayColumns',
    'questions', (SELECT jsonb_agg(jsonb_build_object(
      'id', frozen.content->'question'->>'id', 'question_text', frozen.content->'question'->'questionText',
      'index', frozen.content->'question'->'index', 'response_type', frozen.content->'question'->>'responseType',
      'answer_scheme', frozen.content->'question'->>'answerScheme',
      'answer_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.value->>'id', 'answer_text', option.value->'answerText', 'index', option.value->'index') ORDER BY option.ordinality)
        FROM jsonb_array_elements(frozen.content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
    ) ORDER BY frozen.position) FROM frozen WHERE frozen.content->'stem' = stems.stem)
  ) ORDER BY stems.position) FROM stems), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_set_content(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_set_content(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_save_single_choice(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid, p_option_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'This set has not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This set is complete' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.deadline_at IS NOT NULL AND now() >= attempt.deadline_at THEN
    RAISE EXCEPTION 'The set timer has expired' USING ERRCODE = 'PT409';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question
    WHERE question->>'question_id' = p_question_id::text AND question->>'answer_scheme' IN ('single_choice', 'situational_judgement_rating')
      AND (p_option_id IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = p_option_id::text))
  ) THEN
    RAISE EXCEPTION 'Invalid set response' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_set_attempts
  SET current_question_id = p_question_id,
    responses = jsonb_set(responses, ARRAY[p_question_id::text], jsonb_build_object('kind', 'single_select', 'selectedOptionId', p_option_id), true)
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_save_single_choice(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_save_single_choice(uuid, uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_save_placement(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid, p_placements jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_set_attempts%ROWTYPE; scheme text;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'This set has not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This set is complete' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.deadline_at IS NOT NULL AND now() >= attempt.deadline_at THEN
    RAISE EXCEPTION 'The set timer has expired' USING ERRCODE = 'PT409';
  END IF;
  SELECT question->>'answer_scheme' INTO scheme FROM jsonb_array_elements(attempt.marking_snapshot) question
  WHERE question->>'question_id' = p_question_id::text
    AND question->>'answer_scheme' IN ('decision_making_binary_placement', 'situational_judgement_most_least');
  IF scheme IS NULL OR jsonb_typeof(p_placements) IS DISTINCT FROM 'object' OR octet_length(p_placements::text) > 8192 THEN
    RAISE EXCEPTION 'Invalid set response' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_placements) entry
    WHERE jsonb_typeof(entry.value) <> 'string'
      OR (scheme = 'decision_making_binary_placement' AND entry.value #>> '{}' NOT IN ('yes', 'no'))
      OR (scheme = 'situational_judgement_most_least' AND entry.value #>> '{}' NOT IN ('most', 'least'))
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question
        CROSS JOIN LATERAL jsonb_array_elements(question->'options') option
        WHERE question->>'question_id' = p_question_id::text AND option->>'id' = entry.key)
  ) OR (scheme = 'situational_judgement_most_least' AND EXISTS (
    SELECT 1 FROM jsonb_each_text(p_placements) entry GROUP BY entry.value HAVING count(*) > 1
  )) THEN
    RAISE EXCEPTION 'Invalid set response' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_set_attempts
  SET current_question_id = p_question_id,
    responses = jsonb_set(responses, ARRAY[p_question_id::text], jsonb_build_object('kind', 'placement', 'placements', p_placements), true)
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_save_placement(uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_save_placement(uuid, uuid, uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_move_question(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'This set has not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This set is complete' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.deadline_at IS NOT NULL AND now() >= attempt.deadline_at THEN
    RAISE EXCEPTION 'The set timer has expired' USING ERRCODE = 'PT409';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE question->>'question_id' = p_question_id::text) THEN
    RAISE EXCEPTION 'Invalid set question' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_set_attempts SET current_question_id = p_question_id WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_move_question(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_move_question(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_finish_set(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'This set has not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NULL AND (live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id) THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.completed_at IS NULL THEN
    UPDATE public.ucat_live_student_set_attempts SET completed_at = LEAST(now(), COALESCE(deadline_at, now()))
    WHERE id = attempt.id RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_finish_set(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_finish_set(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_score_input(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR KEY SHARE OF assignment;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'This set is not complete' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('student_id', attempt.student_id, 'marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_score_input(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_score_input(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_current_score_input(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  JOIN public.ucat_live_sessions live ON live.session_id = existing.session_id AND live.active_block_id = existing.block_id AND live.ended_at IS NULL
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Live set unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_current_score_input(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_current_score_input(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_record_current_score(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_responses jsonb, p_score numeric, p_correct_count integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  IF p_score IS NULL OR p_score < 0 OR p_correct_count IS NULL OR p_correct_count < 0 OR jsonb_typeof(p_responses) IS DISTINCT FROM 'object' OR p_correct_count > (SELECT count(*) FROM jsonb_object_keys(p_responses)) THEN
    RAISE EXCEPTION 'Invalid live score' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_set_attempts attempt SET current_score_points = p_score, current_correct_count = p_correct_count, current_score_responses = p_responses
  FROM public.students student, public.sessions_students assignment, public.ucat_live_sessions live
  WHERE attempt.student_id = student.id AND student.user_id = p_actor_user_id
    AND assignment.student_id = student.id AND assignment.session_id = attempt.session_id
    AND live.session_id = attempt.session_id AND live.active_block_id = attempt.block_id AND live.ended_at IS NULL
    AND attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.completed_at IS NULL AND attempt.responses = p_responses;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_record_current_score(uuid,uuid,uuid,jsonb,numeric,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_record_current_score(uuid,uuid,uuid,jsonb,numeric,integer) TO service_role;

ALTER TABLE public.student_question_set_attempts
  ADD COLUMN live_session_id uuid REFERENCES public.sessions(id),
  ADD COLUMN live_block_id uuid REFERENCES public.ucat_live_session_blocks(id);
CREATE UNIQUE INDEX student_question_set_attempts_live_block_student_idx
  ON public.student_question_set_attempts(live_block_id, student_id) WHERE live_block_id IS NOT NULL;

CREATE FUNCTION public.ucat_live_student_record_score(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_score numeric, p_total numeric, p_question_scores jsonb, p_scaled_score numeric, p_scoring_model_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_set_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_set_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'This set is not complete' USING ERRCODE = 'PT409'; END IF;
  IF p_score IS NULL OR p_total IS NULL OR p_score < 0 OR p_total <= 0 OR p_score > p_total
    OR (p_scaled_score IS NULL) <> (p_scoring_model_version IS NULL)
    OR (p_scaled_score IS NOT NULL AND (p_scaled_score < 300 OR p_scaled_score > 900)) THEN
    RAISE EXCEPTION 'Invalid live score' USING ERRCODE = '22023';
  END IF;
  IF attempt.score_points IS NOT NULL AND (attempt.score_points <> p_score OR attempt.total_points <> p_total OR EXISTS (
    SELECT 1 FROM public.student_question_set_attempts published WHERE published.id = attempt.id
      AND (published.scaled_score IS DISTINCT FROM p_scaled_score OR published.scoring_model_version IS DISTINCT FROM p_scoring_model_version)
  )) THEN
    RAISE EXCEPTION 'The live score is already recorded' USING ERRCODE = 'PT409';
  END IF;
  IF jsonb_typeof(p_question_scores) IS DISTINCT FROM 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(p_question_scores)) <> jsonb_array_length(attempt.marking_snapshot)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question
      WHERE jsonb_typeof(p_question_scores -> (question->>'question_id')) IS DISTINCT FROM 'number')
    OR (SELECT COALESCE(sum(value::numeric), 0) FROM jsonb_each_text(p_question_scores)) <> p_score THEN
    RAISE EXCEPTION 'Invalid question scores' USING ERRCODE = '22023';
  END IF;
  IF attempt.score_points IS NULL THEN
    INSERT INTO public.student_question_set_attempts (id, student_id, question_set_id, attempted_at, content_snapshot, live_session_id, live_block_id)
    VALUES (attempt.id, attempt.student_id, attempt.question_set_id, attempt.started_at, attempt.set_content_snapshot, attempt.session_id, attempt.block_id);
    INSERT INTO public.student_question_attempts (student_id, student_question_set_attempt_id, question_id, answer_snapshot, score, is_submitted, attempted_at, was_timed, mode, content_snapshot)
    SELECT attempt.student_id, attempt.id, (question->>'question_id')::uuid,
      jsonb_build_object('type', 'ucat_response_v1', 'questionId', question->>'question_id', 'answerScheme', question->>'answer_scheme',
        'response', COALESCE(attempt.responses -> (question->>'question_id'), CASE WHEN question->>'response_type' = 'drag_and_drop'
          THEN '{"kind":"placement","placements":{}}'::jsonb ELSE '{"kind":"single_select","selectedOptionId":null}'::jsonb END)),
      (p_question_scores ->> (question->>'question_id'))::numeric, true, attempt.started_at, attempt.deadline_at IS NOT NULL, 'set', question->'content_snapshot'
    FROM jsonb_array_elements(attempt.marking_snapshot) question;
    UPDATE public.student_question_set_attempts SET completed_at = attempt.completed_at, score_points = p_score, total_points = p_total,
      scaled_score = p_scaled_score, scoring_model_version = p_scoring_model_version,
      time_taken_seconds = GREATEST(0, floor(extract(epoch FROM attempt.completed_at - attempt.started_at))::integer)
    WHERE id = attempt.id;
  END IF;
  UPDATE public.ucat_live_student_set_attempts SET score_points = p_score, total_points = p_total WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'deadline_at', attempt.deadline_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'completed_at', attempt.completed_at,
    'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_record_score(uuid, uuid, uuid, numeric, numeric, jsonb, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_record_score(uuid, uuid, uuid, numeric, numeric, jsonb, numeric, text) TO service_role;

CREATE VIEW public.vstudent_ucat_live_completed_attempts WITH (security_barrier = true) AS
SELECT attempt.id, attempt.live_session_id
FROM public.student_question_set_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL;
REVOKE ALL ON public.vstudent_ucat_live_completed_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_completed_attempts TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_student_ucat_section_progress_summary(
  p_section_number INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_student_id UUID;
  v_subject_id UUID;
  v_has_online_access BOOLEAN;
  v_has_in_person_access BOOLEAN;
BEGIN
  SELECT student.id
  INTO v_student_id
  FROM public.students student
  WHERE student.user_id = (SELECT auth.uid());

  SELECT subject.id
  INTO v_subject_id
  FROM public.subjects subject
  WHERE subject.name = 'UCAT'
  LIMIT 1;

  SELECT EXISTS (
    SELECT 1
    FROM public.student_subscriptions subscription
    WHERE subscription.student_id = v_student_id
      AND subscription.subject_id = v_subject_id
      AND subscription.status IN ('trialing', 'active', 'past_due')
    UNION ALL
    SELECT 1
    FROM public.students_online_access_manual manual_access
    WHERE manual_access.student_id = v_student_id
      AND manual_access.subject_id = v_subject_id
  )
  INTO v_has_online_access;

  SELECT EXISTS (
    SELECT 1
    FROM public.classes_students enrollment
    JOIN public.classes class ON class.id = enrollment.class_id
    WHERE enrollment.student_id = v_student_id
      AND enrollment.unenrolled_at IS NULL
      AND class.subject_id = v_subject_id
  )
  INTO v_has_in_person_access;

  IF v_student_id IS NULL
    OR NOT (v_has_online_access OR v_has_in_person_access OR EXISTS (
      SELECT 1 FROM public.student_question_set_attempts attempt
      WHERE attempt.student_id = v_student_id AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL
    ))
  THEN
    RETURN NULL;
  END IF;

  IF v_has_in_person_access THEN
    RETURN (
      WITH selected_section AS (
        SELECT section.id, section.name, section.section_number
        FROM public.vstudent_ucat_sections section
        WHERE section.section_number = p_section_number
      ),
      progress AS (
        SELECT item.category_id, item.correct_score, item.max_score
        FROM public.vstudent_ucat_my_question_progress item
        JOIN selected_section section ON section.id = item.section_id
      ),
      question_counts AS (
        SELECT item.question_stem_category_id, item.total_questions
        FROM public.vstudent_ucat_public_question_counts item
        JOIN selected_section section ON section.id = item.section_id
      ),
      category_rows AS (
        SELECT
          category.id::TEXT AS category_id,
          coalesce(category.name, 'Unknown') AS category_name,
          coalesce(progress.correct_score, 0)::INTEGER AS correct_score,
          coalesce(progress.max_score, 0)::INTEGER AS max_score,
          question_counts.total_questions::INTEGER AS total_public_questions
        FROM public.vstudent_ucat_question_stem_categories category
        JOIN selected_section section
          ON section.id = category.ucat_section_id
        LEFT JOIN progress ON progress.category_id = category.id
        LEFT JOIN question_counts
          ON question_counts.question_stem_category_id = category.id

        UNION ALL

        SELECT
          '__uncategorized__'::TEXT,
          'Uncategorized'::TEXT,
          progress.correct_score::INTEGER,
          progress.max_score::INTEGER,
          question_counts.total_questions::INTEGER
        FROM progress
        LEFT JOIN question_counts
          ON question_counts.question_stem_category_id IS NULL
        WHERE progress.category_id IS NULL AND progress.max_score > 0
      ),
      category_payload AS (
        SELECT coalesce(
          jsonb_agg(
            jsonb_build_object(
              'categoryId', category_id,
              'categoryName', category_name,
              'correctScore', correct_score,
              'maxScore', max_score,
              'percentage', CASE
                WHEN max_score > 0
                  THEN round(correct_score::NUMERIC / max_score * 100)::INTEGER
                ELSE 0
              END,
              'totalPublicQuestions', total_public_questions
            )
            ORDER BY category_name
          ),
          '[]'::JSONB
        ) AS categories
        FROM category_rows
      ),
      progress_totals AS (
        SELECT
          coalesce(sum(correct_score), 0)::INTEGER AS correct_score,
          coalesce(sum(max_score), 0)::INTEGER AS max_score
        FROM progress
      ),
      question_totals AS (
        SELECT coalesce(sum(total_questions), 0)::INTEGER AS total_questions
        FROM question_counts
      ),
      public_sets AS (
        SELECT
          count(*)::INTEGER AS total_sets,
          count(*) FILTER (
            WHERE coalesce(question_set.time_limit_seconds, 0) > 0
          )::INTEGER AS timed_sets
        FROM public.vstudent_ucat_question_sets question_set
        WHERE question_set.section_number = p_section_number
          AND question_set.is_available_in_sets_library
      ),
      set_progress AS (
        SELECT
          coalesce(sum(item.total_completed), 0)::INTEGER AS total_completed,
          coalesce(sum(item.untimed_completed), 0)::INTEGER AS untimed_completed,
          coalesce(sum(item.timed_completed), 0)::INTEGER AS timed_completed
        FROM public.vstudent_ucat_section_set_progress item
        JOIN selected_section section ON section.id = item.section_id
      )
      SELECT jsonb_build_object(
        'section', jsonb_build_object(
          'sectionId', section.id,
          'sectionName', coalesce(section.name, 'Unknown'),
          'sectionNumber', section.section_number,
          'correctScore', progress_totals.correct_score,
          'maxScore', progress_totals.max_score,
          'percentage', CASE
            WHEN progress_totals.max_score > 0 THEN round(
              progress_totals.correct_score::NUMERIC
                / progress_totals.max_score * 100
            )::INTEGER
            ELSE 0
          END,
          'totalPublicQuestions', question_totals.total_questions
        ),
        'categoryProgress', category_payload.categories,
        'totalPublicSets', public_sets.total_sets,
        'totalPublicUntimedSets', public_sets.total_sets - public_sets.timed_sets,
        'totalPublicTimedSets', public_sets.timed_sets,
        'setsCompleted', set_progress.total_completed,
        'untimedSetsCompleted', set_progress.untimed_completed,
        'timedSetsCompleted', set_progress.timed_completed
      )
      FROM selected_section section
      CROSS JOIN category_payload
      CROSS JOIN progress_totals
      CROSS JOIN question_totals
      CROSS JOIN public_sets
      CROSS JOIN set_progress
    );
  END IF;

  RETURN (
    WITH selected_section AS MATERIALIZED (
      SELECT section.id, section.name, section.section_number
      FROM public.ucat_sections section
      WHERE section.section_number = p_section_number
    ),
    progress_rows AS MATERIALIZED (
      SELECT item.*
      FROM public.student_ucat_question_progress item
      JOIN selected_section section ON section.id = item.section_id
      JOIN public.ucat_questions question
        ON question.id = item.question_id
       AND question.deleted_at IS NULL
      JOIN public.question_stems stem
        ON stem.id = item.question_stem_id
       AND stem.deleted_at IS NULL
       AND stem.status = 'published'
       AND stem.access_scope = 'public'
      WHERE item.student_id = v_student_id
    ),
    weighted_progress AS (
      SELECT
        item.*,
        row_number() OVER (
          PARTITION BY item.section_id, item.question_stem_id
          ORDER BY item.question_id
        ) AS stem_question_rank
      FROM progress_rows item
    ),
    progress AS MATERIALIZED (
      SELECT
        item.category_id,
        coalesce(sum(item.best_score), 0)::INTEGER AS correct_score,
        sum(
          CASE
            WHEN item.answer_scheme = 'decision_making_binary_placement'
              THEN CASE WHEN item.stem_question_rank = 1 THEN 2 ELSE 0 END
            ELSE 1
          END
        )::INTEGER AS max_score
      FROM weighted_progress item
      GROUP BY item.category_id
    ),
    question_counts AS MATERIALIZED (
      SELECT item.question_stem_category_id, item.total_questions
      FROM public.ucat_public_question_counts_cache item
      JOIN selected_section section ON section.id = item.section_id
    ),
    category_rows AS (
      SELECT
        category.id::TEXT AS category_id,
        coalesce(category.name, 'Unknown') AS category_name,
        coalesce(progress.correct_score, 0)::INTEGER AS correct_score,
        coalesce(progress.max_score, 0)::INTEGER AS max_score,
        question_counts.total_questions::INTEGER AS total_public_questions
      FROM public.question_stem_categories category
      JOIN selected_section section ON section.id = category.ucat_section_id
      LEFT JOIN progress ON progress.category_id = category.id
      LEFT JOIN question_counts
        ON question_counts.question_stem_category_id = category.id

      UNION ALL

      SELECT
        '__uncategorized__'::TEXT,
        'Uncategorized'::TEXT,
        progress.correct_score::INTEGER,
        progress.max_score::INTEGER,
        question_counts.total_questions::INTEGER
      FROM progress
      LEFT JOIN question_counts
        ON question_counts.question_stem_category_id IS NULL
      WHERE progress.category_id IS NULL AND progress.max_score > 0
    ),
    category_payload AS (
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object(
            'categoryId', category_id,
            'categoryName', category_name,
            'correctScore', correct_score,
            'maxScore', max_score,
            'percentage', CASE
              WHEN max_score > 0
                THEN round(correct_score::NUMERIC / max_score * 100)::INTEGER
              ELSE 0
            END,
            'totalPublicQuestions', total_public_questions
          )
          ORDER BY category_name
        ),
        '[]'::JSONB
      ) AS categories
      FROM category_rows
    ),
    progress_totals AS (
      SELECT
        coalesce(sum(correct_score), 0)::INTEGER AS correct_score,
        coalesce(sum(max_score), 0)::INTEGER AS max_score
      FROM progress
    ),
    question_totals AS (
      SELECT coalesce(sum(total_questions), 0)::INTEGER AS total_questions
      FROM question_counts
    ),
    public_sets AS (
      SELECT
        count(*)::INTEGER AS total_sets,
        count(*) FILTER (
          WHERE coalesce(question_set.time_limit_seconds, 0) > 0
        )::INTEGER AS timed_sets
      FROM public.question_sets question_set
      JOIN selected_section section ON section.id = question_set.section_id
      LEFT JOIN public.ucat_mocks parent ON parent.id = question_set.mock_id
      WHERE question_set.deleted_at IS NULL
        AND question_set.status = 'published'
        AND question_set.access_scope = 'public'
        AND (
          parent.id IS NULL
          OR parent.deleted_at IS NOT NULL
          OR parent.status IS DISTINCT FROM 'published'
        )
    ),
    set_progress AS (
      SELECT
        count(DISTINCT attempt.question_set_id)::INTEGER AS total_completed,
        count(DISTINCT attempt.question_set_id) FILTER (
          WHERE NOT attempt.was_timed
        )::INTEGER AS untimed_completed,
        count(DISTINCT attempt.question_set_id) FILTER (
          WHERE attempt.was_timed
        )::INTEGER AS timed_completed
      FROM public.student_question_set_attempts attempt
      JOIN public.question_sets question_set
        ON question_set.id = attempt.question_set_id
      JOIN selected_section section ON section.id = question_set.section_id
      WHERE attempt.student_id = v_student_id
        AND attempt.completed_at IS NOT NULL
        AND question_set.deleted_at IS NULL
        AND question_set.status = 'published'
        AND question_set.access_scope = 'public'
    )
    SELECT jsonb_build_object(
      'section', jsonb_build_object(
        'sectionId', section.id,
        'sectionName', coalesce(section.name, 'Unknown'),
        'sectionNumber', section.section_number,
        'correctScore', progress_totals.correct_score,
        'maxScore', progress_totals.max_score,
        'percentage', CASE
          WHEN progress_totals.max_score > 0 THEN round(
            progress_totals.correct_score::NUMERIC
              / progress_totals.max_score * 100
          )::INTEGER
          ELSE 0
        END,
        'totalPublicQuestions', question_totals.total_questions
      ),
      'categoryProgress', category_payload.categories,
      'totalPublicSets', public_sets.total_sets,
      'totalPublicUntimedSets', public_sets.total_sets - public_sets.timed_sets,
      'totalPublicTimedSets', public_sets.timed_sets,
      'setsCompleted', set_progress.total_completed,
      'untimedSetsCompleted', set_progress.untimed_completed,
      'timedSetsCompleted', set_progress.timed_completed
    )
    FROM selected_section section
    CROSS JOIN category_payload
    CROSS JOIN progress_totals
    CROSS JOIN question_totals
    CROSS JOIN public_sets
    CROSS JOIN set_progress
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.get_student_ucat_section_progress_summary(INTEGER)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.get_student_ucat_section_progress_summary(INTEGER)
  TO authenticated;

COMMENT ON FUNCTION
  public.get_student_ucat_section_progress_summary(INTEGER) IS
  'Builds one authenticated Student section progress response; the common online-only path avoids nested Student catalogue view planning.';

CREATE VIEW public.vtutor_ucat_live_student_set_progress WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0) AS answered_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END AS question_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality
    FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END AS question_position,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END AS score_points,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END AS correct_count,
  attempt.total_points,
  (presence.last_seen_at > now() - interval '35 seconds') IS TRUE AS present
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'set'
LEFT JOIN public.ucat_live_student_set_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id;
REVOKE ALL ON public.vtutor_ucat_live_student_set_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_student_set_progress TO authenticated, service_role;

CREATE FUNCTION public.ucat_live_student_trainer_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT jsonb_build_object(
    'student_id', (SELECT student.id FROM public.students student WHERE student.user_id = p_actor_user_id),
    'trainer', jsonb_build_object('id', trainer.id, 'key', trainer.key, 'name', trainer.name),
    'config', jsonb_build_object('time_limit_seconds', config.time_limit_seconds, 'points_correct', config.points_correct,
      'points_wrong', config.points_wrong, 'streak_multiplier_steps', config.streak_multiplier_steps,
      'speed_bonus_enabled', config.speed_bonus_enabled, 'speed_bonus_max_points', config.speed_bonus_max_points,
      'speed_bonus_window_seconds', config.speed_bonus_window_seconds),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'content', item.content) ORDER BY selected.position)
      FROM unnest(block.trainer_item_ids) WITH ORDINALITY selected(id, position)
      JOIN public.ucat_skill_trainer_items item ON item.id = selected.id), '[]'::jsonb)) INTO result
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_skill_trainers trainer ON trainer.id = block.resource_id
  JOIN public.ucat_skill_trainer_config config ON config.skill_trainer_id = trainer.id
  WHERE live.session_id = p_session_id AND live.ended_at IS NULL AND block.id = p_block_id AND block.resource_kind = 'skill-trainer';
  IF NOT FOUND THEN RAISE EXCEPTION 'This trainer is not active' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_trainer_content(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_trainer_content(uuid, uuid, uuid) TO service_role;

CREATE TABLE public.ucat_live_student_trainer_attempts (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  block_id uuid NOT NULL REFERENCES public.ucat_live_session_blocks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  state jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0,
  PRIMARY KEY (block_id, student_id)
);
ALTER TABLE public.ucat_live_student_trainer_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_trainer_attempts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_student_trainer_start(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_initial_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; current_state jsonb;
BEGIN
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_trainer_content(p_actor_user_id, p_session_id, p_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  INSERT INTO public.ucat_live_student_trainer_attempts(session_id, block_id, student_id, state)
    VALUES (p_session_id, p_block_id, actor_id, p_initial_state) ON CONFLICT (block_id, student_id) DO NOTHING;
  SELECT state INTO current_state FROM public.ucat_live_student_trainer_attempts WHERE block_id = p_block_id AND student_id = actor_id;
  RETURN current_state;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_trainer_start(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_trainer_start(uuid,uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_trainer_save(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_expected_version integer, p_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; saved jsonb;
BEGIN
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_trainer_content(p_actor_user_id, p_session_id, p_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  UPDATE public.ucat_live_student_trainer_attempts SET state = p_state, version = version + 1
  WHERE block_id = p_block_id AND session_id = p_session_id AND student_id = actor_id AND version = p_expected_version
    AND ((state->'attempt'->>'ends_at')::timestamptz > clock_timestamp() OR (p_state->>'isCompleted')::boolean IS TRUE)
  RETURNING state INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trainer attempt changed' USING ERRCODE = 'PT409'; END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_trainer_save(uuid,uuid,uuid,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_trainer_save(uuid,uuid,uuid,integer,jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_review(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; review jsonb;
BEGIN
  SELECT student.id INTO actor_id
  FROM public.sessions session
  JOIN public.sessions_students assignment ON assignment.session_id = session.id
  JOIN public.students student ON student.id = assignment.student_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND student.user_id = p_actor_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id AND ended_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This session has not ended' USING ERRCODE = 'PT409';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('block_id', block.id, 'position', block.position,
    'resource_kind', block.resource_kind,
    'label', COALESCE(set_attempt.set_content_snapshot->>'catalogName', trainer.name, block.resource_kind),
    'completed', CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.completed_at IS NOT NULL WHEN question_attempt.id IS NOT NULL THEN question_attempt.completed_at IS NOT NULL ELSE (trainer_attempt.state->>'isCompleted')::boolean END,
    'score', CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.score_points WHEN question_attempt.id IS NOT NULL THEN question_attempt.score_points ELSE (trainer_attempt.state->'attempt'->>'score')::numeric END,
    'total', COALESCE(set_attempt.total_points, question_attempt.total_points),
    'answered', CASE WHEN set_attempt.id IS NOT NULL OR question_attempt.id IS NOT NULL THEN (SELECT count(*) FROM jsonb_each(COALESCE(set_attempt.responses, question_attempt.responses)) response
      WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
         OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)) ELSE NULL END,
    'question_count', CASE WHEN set_attempt.id IS NOT NULL OR question_attempt.id IS NOT NULL THEN jsonb_array_length(COALESCE(set_attempt.marking_snapshot, question_attempt.marking_snapshot)) ELSE NULL END
  ) ORDER BY block.position), '[]'::jsonb) INTO review
  FROM public.ucat_live_session_blocks block
  LEFT JOIN public.ucat_live_student_set_attempts set_attempt ON set_attempt.block_id = block.id AND set_attempt.student_id = actor_id
  LEFT JOIN public.ucat_live_student_question_attempts question_attempt ON question_attempt.block_id = block.id AND question_attempt.student_id = actor_id AND question_attempt.module_block_id IS NULL
  LEFT JOIN public.ucat_live_student_trainer_attempts trainer_attempt ON trainer_attempt.block_id = block.id AND trainer_attempt.student_id = actor_id
  LEFT JOIN public.ucat_skill_trainers trainer ON block.resource_kind = 'skill-trainer' AND trainer.id = block.resource_id
  WHERE block.session_id = p_session_id AND (set_attempt.id IS NOT NULL OR question_attempt.id IS NOT NULL OR trainer_attempt.student_id IS NOT NULL);
  RETURN review;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_review(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_review(uuid,uuid) TO service_role;

CREATE VIEW public.vtutor_ucat_live_student_work WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, block.resource_kind,
  COALESCE(set_attempt.set_content_snapshot->>'catalogName', trainer.name, block.resource_kind) AS label,
  CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.completed_at IS NOT NULL ELSE (trainer_attempt.state->>'isCompleted')::boolean END AS completed,
  CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.score_points ELSE (trainer_attempt.state->'attempt'->>'score')::numeric END AS score,
  set_attempt.total_points AS total
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
LEFT JOIN public.ucat_live_student_set_attempts set_attempt ON set_attempt.block_id = block.id AND set_attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_trainer_attempts trainer_attempt ON trainer_attempt.block_id = block.id AND trainer_attempt.student_id = roster.student_id
LEFT JOIN public.ucat_skill_trainers trainer ON block.resource_kind = 'skill-trainer' AND trainer.id = block.resource_id
WHERE set_attempt.id IS NOT NULL OR trainer_attempt.student_id IS NOT NULL;
REVOKE ALL ON public.vtutor_ucat_live_student_work FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_student_work TO authenticated, service_role;

CREATE VIEW public.vtutor_ucat_live_session_review WITH (security_barrier = true) AS
SELECT work.* FROM public.vtutor_ucat_live_student_work work
JOIN public.ucat_live_sessions live ON live.session_id = work.session_id AND live.ended_at IS NOT NULL;
REVOKE ALL ON public.vtutor_ucat_live_session_review FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vtutor_ucat_live_session_review TO authenticated, service_role;

CREATE FUNCTION public.ucat_live_set_review_payload(p_student_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  SELECT jsonb_build_object('questions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'position', question.ordinality, 'content', question.value->'content_snapshot', 'response', attempt.responses->(question.value->>'question_id')
  ) ORDER BY question.ordinality) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE attempt.completed_at IS NOT NULL OR (attempt.responses->(question.value->>'question_id')->>'kind' = 'single_select'
      AND jsonb_typeof(attempt.responses->(question.value->>'question_id')->'selectedOptionId') = 'string')
      OR (attempt.responses->(question.value->>'question_id')->>'kind' = 'placement'
      AND attempt.responses->(question.value->>'question_id')->'placements' <> '{}'::jsonb)), '[]'::jsonb))
  INTO result FROM public.ucat_live_student_set_attempts attempt
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.student_id = p_student_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'No set attempt for this block' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_set_review_payload(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_set_review_payload(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_set_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_id uuid;
BEGIN
  PERFORM public.ucat_live_student_review(p_actor_user_id, p_session_id);
  SELECT id INTO student_id FROM public.students WHERE user_id = p_actor_user_id;
  RETURN public.ucat_live_set_review_payload(student_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_set_review(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_set_review(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_set_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_user_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
      AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence
  ) THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  SELECT student.user_id INTO student_user_id FROM public.sessions_students assignment
    JOIN public.students student ON student.id = assignment.student_id
    WHERE assignment.session_id = p_session_id AND assignment.student_id = p_student_id;
  IF student_user_id IS NULL THEN RAISE EXCEPTION 'Student not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN public.ucat_live_student_set_review(student_user_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_set_review(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_set_review(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_current_set(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    JOIN public.ucat_live_session_presence presence ON presence.session_id = session.id AND presence.staff_id = tutor.id
    JOIN public.sessions_students roster ON roster.session_id = session.id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence AND presence.last_seen_at > now() - interval '35 seconds' AND roster.student_id = p_student_id)
  THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL)
  THEN RAISE EXCEPTION 'The live session is not active' USING ERRCODE = 'PT409'; END IF;
  RETURN public.ucat_live_set_review_payload(p_student_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_current_set(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_current_set(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_trainer_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    JOIN public.sessions_students roster ON roster.session_id = session.id
    JOIN public.ucat_live_sessions live ON live.session_id = session.id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence AND roster.student_id = p_student_id
      AND live.started_at IS NOT NULL AND (live.ended_at IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.ucat_live_session_presence presence
        WHERE presence.session_id = session.id AND presence.staff_id = tutor.id AND presence.last_seen_at > now() - interval '35 seconds')))
  THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object('score', attempt.state#>'{attempt,score}', 'itemsCompleted', attempt.state#>'{attempt,current_item_index}',
    'startedAt', attempt.state#>'{attempt,started_at}', 'completedAt', attempt.state#>'{attempt,completed_at}', 'completed', attempt.state->'isCompleted')
  INTO result FROM public.ucat_live_student_trainer_attempts attempt
  JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id AND block.session_id = attempt.session_id
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.student_id = p_student_id AND block.resource_kind = 'skill-trainer';
  IF result IS NULL THEN RAISE EXCEPTION 'Trainer attempt unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_trainer_review(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_trainer_review(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_progress(p_actor_user_id uuid, p_session_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_user_id uuid; result jsonb;
BEGIN
  SELECT student.user_id INTO student_user_id
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  JOIN public.sessions_students roster ON roster.session_id = session.id
  JOIN public.students student ON student.id = roster.student_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence AND roster.student_id = p_student_id;
  IF student_user_id IS NULL THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object(
    'sectionSummaries', (
      WITH ranked AS (
        SELECT progress.*, row_number() OVER (PARTITION BY progress.section_id, progress.question_stem_id ORDER BY progress.question_id) AS stem_rank
        FROM public.student_ucat_question_progress progress
        JOIN public.ucat_questions question ON question.id = progress.question_id AND question.deleted_at IS NULL
        JOIN public.question_stems stem ON stem.id = progress.question_stem_id AND stem.deleted_at IS NULL
        WHERE progress.student_id = p_student_id
      ), scores AS (
        SELECT section_id, category_id, sum(best_score) AS correct_score,
          sum(CASE WHEN answer_scheme = 'decision_making_binary_placement' THEN CASE WHEN stem_rank = 1 THEN 2 ELSE 0 END ELSE 1 END)::integer AS max_score
        FROM ranked GROUP BY section_id, category_id
      )
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'section', jsonb_build_object('sectionId', section.id, 'sectionName', section.name, 'sectionNumber', section.section_number,
          'correctScore', coalesce(totals.correct_score, 0), 'maxScore', coalesce(totals.max_score, 0),
          'percentage', CASE WHEN coalesce(totals.max_score, 0) > 0 THEN round(totals.correct_score::numeric * 100 / totals.max_score)::integer ELSE 0 END),
        'categoryProgress', coalesce(categories.items, '[]'::jsonb)
      ) ORDER BY section.section_number), '[]'::jsonb)
      FROM public.ucat_sections section
      LEFT JOIN LATERAL (SELECT sum(correct_score) AS correct_score, sum(max_score) AS max_score FROM scores WHERE section_id = section.id) totals ON true
      LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('categoryId', coalesce(category.id::text, '__uncategorized__'), 'categoryName', coalesce(category.name, 'Uncategorized'),
        'correctScore', scores.correct_score, 'maxScore', scores.max_score,
        'percentage', CASE WHEN scores.max_score > 0 THEN round(scores.correct_score::numeric * 100 / scores.max_score)::integer ELSE 0 END) ORDER BY category.name NULLS LAST) AS items
        FROM scores LEFT JOIN public.question_stem_categories category ON category.id = scores.category_id WHERE scores.section_id = section.id) categories ON true
      WHERE section.section_number BETWEEN 1 AND 4
    ),
    'setAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', attempt.id, 'attemptedAt', attempt.attempted_at, 'completedAt', attempt.completed_at,
      'questionSetId', attempt.question_set_id, 'questionSetName', public.ucat_question_set_catalog_name(attempt.question_set_id),
      'studentUcatMockAttemptId', attempt.student_ucat_mock_attempt_id, 'liveSessionId', attempt.live_session_id,
      'wasTimed', attempt.was_timed, 'scaledScore', attempt.scaled_score, 'sectionId', question_set.section_id,
      'scorePoints', attempt.score_points, 'totalPoints', attempt.total_points, 'timeTakenSeconds', attempt.time_taken_seconds,
      'setTimeLimitSeconds', attempt.set_time_limit_seconds, 'effectivePace', attempt.effective_pace_multiplier,
      'studentSetSpeed', attempt.student_set_speed, 'studentExamSpeed', attempt.student_exam_speed,
      'reviewCompletedAt', review.completed_at) ORDER BY attempt.attempted_at), '[]'::jsonb)
      FROM public.student_question_set_attempts attempt JOIN public.question_sets question_set ON question_set.id = attempt.question_set_id
      LEFT JOIN public.student_ucat_mock_attempts mock ON mock.id = attempt.student_ucat_mock_attempt_id
      LEFT JOIN public.student_ucat_attempt_reviews review ON review.student_id = attempt.student_id AND review.attempt_type = 'set_attempt' AND review.attempt_id = attempt.id
      WHERE attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
        AND (attempt.student_ucat_mock_attempt_id IS NULL OR (mock.completed_at IS NOT NULL AND mock.discarded_at IS NULL AND mock.expired_at IS NULL))),
    'practiceAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', attempt.id, 'attemptedAt', attempt.started_at, 'completedAt', attempt.completed_at,
      'ucatSectionId', attempt.ucat_section_id, 'sectionName', section.name, 'scorePoints', attempt.score_points, 'totalPoints', attempt.total_points,
      'questionCount', attempt.question_count, 'timeTakenSeconds', extract(epoch FROM (attempt.completed_at - attempt.started_at))::integer,
      'unlimited', attempt.unlimited, 'reviewCompletedAt', review.completed_at) ORDER BY attempt.started_at), '[]'::jsonb)
      FROM public.student_practice_sessions attempt JOIN public.ucat_sections section ON section.id = attempt.ucat_section_id
      LEFT JOIN public.student_ucat_attempt_reviews review ON review.student_id = attempt.student_id AND review.attempt_type = 'practice_session' AND review.attempt_id = attempt.id
      WHERE attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL),
    'questionAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('attemptedAt', attempt.attempted_at) ORDER BY attempt.attempted_at), '[]'::jsonb)
      FROM public.student_question_attempts attempt
      LEFT JOIN public.student_question_set_attempts set_attempt ON set_attempt.id = attempt.student_question_set_attempt_id
      LEFT JOIN public.student_ucat_mock_attempts mock ON mock.id = set_attempt.student_ucat_mock_attempt_id
      LEFT JOIN public.student_practice_sessions practice ON practice.id = attempt.student_practice_session_id
      WHERE attempt.student_id = p_student_id AND attempt.is_submitted AND (
        (attempt.student_question_set_attempt_id IS NULL AND attempt.student_practice_session_id IS NULL)
        OR (set_attempt.completed_at IS NOT NULL AND set_attempt.discarded_at IS NULL AND set_attempt.expired_at IS NULL
          AND (set_attempt.student_ucat_mock_attempt_id IS NULL OR (mock.completed_at IS NOT NULL AND mock.discarded_at IS NULL AND mock.expired_at IS NULL)))
        OR (practice.completed_at IS NOT NULL AND practice.discarded_at IS NULL AND practice.expired_at IS NULL))),
    'mockAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('attemptedAt', attempt.attempted_at, 'completedAt', attempt.completed_at, 'scaledScore', attempt.scaled_score) ORDER BY attempt.attempted_at), '[]'::jsonb)
      FROM public.student_ucat_mock_attempts attempt WHERE attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL),
    'projectionSnapshots', (SELECT coalesce(jsonb_agg(jsonb_build_object('date', snapshot.snapshot_date, 'confidence', snapshot.confidence, 'sectionEstimates', snapshot.section_estimates) ORDER BY snapshot.snapshot_date), '[]'::jsonb)
      FROM public.ucat_score_projection_snapshots snapshot WHERE snapshot.student_id = p_student_id)
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_progress(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_progress(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_progress_set_detail(p_actor_user_id uuid, p_session_id uuid, p_student_id uuid, p_attempt_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    JOIN public.sessions_students roster ON roster.session_id = session.id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence AND roster.student_id = p_student_id)
  THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object('attempt', jsonb_build_object('id', attempt.id, 'question_set_id', attempt.question_set_id, 'live_session_id', attempt.live_session_id,
    'attempted_at', attempt.attempted_at, 'completed_at', attempt.completed_at, 'score_points', attempt.score_points, 'total_points', attempt.total_points,
    'scaled_score', attempt.scaled_score, 'time_taken_seconds', attempt.time_taken_seconds, 'set_time_limit_seconds', attempt.set_time_limit_seconds,
    'set_time_limit_at_exam_speed_seconds', attempt.set_time_limit_at_exam_speed_seconds, 'effective_pace_multiplier', attempt.effective_pace_multiplier,
    'student_set_speed', attempt.student_set_speed, 'student_exam_speed', attempt.student_exam_speed, 'content_snapshot', attempt.content_snapshot),
    'questions', (SELECT coalesce(jsonb_agg(jsonb_build_object('question_id', question.question_id, 'score', question.score,
      'time_spent_seconds', question.time_spent_seconds, 'answer_snapshot', question.answer_snapshot, 'is_flagged', question.is_flagged,
      'attempted_at', question.attempted_at, 'content_snapshot', question.content_snapshot) ORDER BY question.attempted_at, question.id), '[]'::jsonb)
      FROM public.student_question_attempts question WHERE question.student_question_set_attempt_id = attempt.id AND question.student_id = p_student_id AND question.is_submitted))
  INTO result FROM public.student_question_set_attempts attempt
  LEFT JOIN public.student_ucat_mock_attempts mock ON mock.id = attempt.student_ucat_mock_attempt_id
  WHERE attempt.id = p_attempt_id AND attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
    AND (attempt.student_ucat_mock_attempt_id IS NULL OR (mock.completed_at IS NOT NULL AND mock.discarded_at IS NULL AND mock.expired_at IS NULL));
  IF result IS NULL THEN RAISE EXCEPTION 'Set attempt unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_progress_set_detail(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_progress_set_detail(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_media_actor(p_actor_user_id uuid, p_session_id uuid, p_role text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE allowed boolean := false;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session JOIN public.subjects subject ON subject.id = session.subject_id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT') OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.ended_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Session call unavailable' USING ERRCODE = 'PT409';
  END IF;
  IF p_role = 'tutor' THEN
    SELECT EXISTS (SELECT 1 FROM public.sessions_staff assignment JOIN public.staff tutor ON tutor.id = assignment.staff_id
      JOIN public.ucat_live_session_presence presence ON presence.session_id = assignment.session_id AND presence.staff_id = tutor.id
      WHERE assignment.session_id = p_session_id AND tutor.user_id = p_actor_user_id AND NOT assignment.planned_absence
        AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND presence.last_seen_at > now() - interval '35 seconds') INTO allowed;
  ELSIF p_role = 'student' THEN
    SELECT EXISTS (SELECT 1 FROM public.sessions_students assignment JOIN public.students student ON student.id = assignment.student_id
      JOIN public.ucat_live_student_presence presence ON presence.session_id = assignment.session_id AND presence.student_id = student.id
      WHERE assignment.session_id = p_session_id AND student.user_id = p_actor_user_id AND presence.last_seen_at > now() - interval '35 seconds') INTO allowed;
  END IF;
  IF NOT allowed THEN RAISE EXCEPTION 'Not present in this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('user_id', p_actor_user_id, 'role', p_role);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_media_actor(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_media_actor(uuid,uuid,text) TO service_role;

CREATE TABLE public.ucat_live_session_delivery (
  session_id uuid PRIMARY KEY REFERENCES public.sessions(id) ON DELETE CASCADE,
  online boolean NOT NULL DEFAULT false,
  name text
);
ALTER TABLE public.ucat_live_session_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_session_delivery FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_call_mode(p_actor_user_id uuid, p_session_id uuid, p_role text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, p_role);
  RETURN EXISTS (SELECT 1 FROM public.ucat_live_session_delivery delivery WHERE delivery.session_id = p_session_id AND delivery.online);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_mode(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_mode(uuid,uuid,text) TO service_role;

CREATE FUNCTION public.ucat_live_waiting_roster(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, 'tutor');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', member.id, 'name', member.name, 'role', member.role, 'present', member.present) ORDER BY member.role, member.name, member.id), '[]'::jsonb)
  INTO result FROM (
    SELECT tutor.id, concat_ws(' ', tutor.first_name, tutor.last_name) AS name, 'tutor'::text AS role,
      COALESCE(presence.last_seen_at > now() - interval '35 seconds', false) AS present
    FROM public.sessions_staff assignment JOIN public.staff tutor ON tutor.id = assignment.staff_id
    LEFT JOIN public.ucat_live_session_presence presence ON presence.session_id = assignment.session_id AND presence.staff_id = tutor.id
    WHERE assignment.session_id = p_session_id AND NOT assignment.planned_absence AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    UNION ALL
    SELECT student.id, concat_ws(' ', student.first_name, student.last_name), 'student'::text,
      COALESCE(presence.last_seen_at > now() - interval '35 seconds', false)
    FROM public.sessions_students assignment JOIN public.students student ON student.id = assignment.student_id
    LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = assignment.session_id AND presence.student_id = student.id
    WHERE assignment.session_id = p_session_id
  ) member;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_waiting_roster(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_waiting_roster(uuid,uuid) TO service_role;

CREATE TABLE public.ucat_live_call_candidates (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL,
  room_name text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  provider_created_at timestamptz,
  cleanup_requested_at timestamptz,
  cleanup_completed_at timestamptz,
  cleanup_next_attempt_at timestamptz NOT NULL DEFAULT now(),
  cleanup_lease_until timestamptz,
  cleanup_lease_token uuid,
  cleanup_lease_confirmed boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ucat_live_call_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_call_candidates FROM PUBLIC, anon, authenticated;

CREATE TABLE public.ucat_live_call_rooms (
  session_id uuid PRIMARY KEY REFERENCES public.sessions(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE,
  room_name text NOT NULL UNIQUE,
  room_url text NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.ucat_live_call_rooms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_call_rooms FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_call_reserve(p_actor_user_id uuid, p_session_id uuid, p_role text, p_room_id uuid, p_name text, p_expires_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, p_role);
  PERFORM 1 FROM public.sessions session JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id AND delivery.online
    WHERE session.id = p_session_id FOR UPDATE OF session;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session call unavailable' USING ERRCODE = 'PT409'; END IF;
  PERFORM 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.ended_at IS NULL FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.ended_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Session call unavailable' USING ERRCODE = 'PT409';
  END IF;
  IF p_name !~ '^ucat-[0-9a-f-]+$' OR p_expires_at <= now() THEN RAISE EXCEPTION 'Invalid call room' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.ucat_live_call_candidates (id, session_id, room_name, expires_at) VALUES (p_room_id, p_session_id, p_name, p_expires_at);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_reserve(uuid,uuid,text,uuid,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_reserve(uuid,uuid,text,uuid,text,timestamptz) TO service_role;

CREATE FUNCTION public.ucat_live_call_mark_created(p_room_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.ucat_live_call_candidates SET provider_created_at = COALESCE(provider_created_at, now()) WHERE id = p_room_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Call candidate unavailable' USING ERRCODE = 'PT409'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_mark_created(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_mark_created(uuid) TO service_role;

CREATE FUNCTION public.ucat_live_call_publish(p_session_id uuid, p_room_id uuid, p_name text, p_url text, p_expires_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.ucat_live_call_rooms%ROWTYPE; expired_id uuid;
BEGIN
  PERFORM 1 FROM public.sessions session JOIN public.subjects subject ON subject.id = session.subject_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT'
    AND EXISTS (SELECT 1 FROM public.ucat_live_session_delivery delivery WHERE delivery.session_id = session.id AND delivery.online)
  FOR UPDATE OF session;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session call unavailable' USING ERRCODE = 'PT409'; END IF;
  PERFORM 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.ended_at IS NULL FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.ended_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Session call unavailable' USING ERRCODE = 'PT409';
  END IF;
  PERFORM 1 FROM public.ucat_live_call_candidates candidate WHERE candidate.id = p_room_id AND candidate.session_id = p_session_id
    AND candidate.room_name = p_name AND candidate.expires_at = p_expires_at AND candidate.provider_created_at IS NOT NULL
    AND candidate.cleanup_requested_at IS NULL FOR UPDATE;
  IF NOT FOUND OR p_name !~ '^ucat-[0-9a-f-]+$' OR p_url !~ '^https://[a-z0-9-]+\.daily\.co/' OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'Invalid call room' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.ucat_live_call_rooms room WHERE room.session_id = p_session_id AND (
    room.expires_at <= now() OR EXISTS (SELECT 1 FROM public.ucat_live_call_candidates old_candidate WHERE old_candidate.id = room.id AND old_candidate.cleanup_requested_at IS NOT NULL)
  ) RETURNING room.id INTO expired_id;
  IF expired_id IS NOT NULL THEN
    UPDATE public.ucat_live_call_candidates SET cleanup_requested_at = COALESCE(cleanup_requested_at, now()) WHERE id = expired_id;
  END IF;
  INSERT INTO public.ucat_live_call_rooms (session_id, id, room_name, room_url, expires_at)
  VALUES (p_session_id, p_room_id, p_name, p_url, p_expires_at) ON CONFLICT (session_id) DO NOTHING;
  SELECT * INTO saved FROM public.ucat_live_call_rooms WHERE session_id = p_session_id;
  IF saved.id <> p_room_id THEN
    UPDATE public.ucat_live_call_candidates SET cleanup_requested_at = COALESCE(cleanup_requested_at, now()) WHERE id = p_room_id;
  END IF;
  RETURN jsonb_build_object('id', saved.id, 'name', saved.room_name, 'url', saved.room_url, 'expiresAt', saved.expires_at);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_publish(uuid,uuid,text,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_publish(uuid,uuid,text,text,timestamptz) TO service_role;

CREATE FUNCTION public.ucat_live_call_ready(p_actor_user_id uuid, p_session_id uuid, p_role text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, p_role);
  SELECT jsonb_build_object('id', room.id, 'name', room.room_name, 'url', room.room_url, 'expiresAt', room.expires_at)
  INTO result FROM public.ucat_live_call_rooms room
  JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = room.session_id AND delivery.online
  JOIN public.ucat_live_call_candidates candidate ON candidate.id = room.id AND candidate.cleanup_requested_at IS NULL
  WHERE room.session_id = p_session_id AND room.expires_at > now();
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_ready(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_ready(uuid,uuid,text) TO service_role;

CREATE FUNCTION public.ucat_live_call_request_cleanup_on_end()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
    UPDATE public.ucat_live_call_candidates SET cleanup_requested_at = COALESCE(cleanup_requested_at, now())
    WHERE session_id = NEW.session_id AND cleanup_completed_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_request_cleanup_on_end() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_call_cleanup_on_end AFTER UPDATE OF ended_at ON public.ucat_live_sessions
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_call_request_cleanup_on_end();

CREATE FUNCTION public.ucat_live_call_request_cleanup(p_room_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.ucat_live_call_candidates candidate WHERE candidate.id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Call candidate unavailable' USING ERRCODE = 'PT409'; END IF;
  UPDATE public.ucat_live_call_candidates candidate SET cleanup_requested_at = COALESCE(candidate.cleanup_requested_at, now())
  WHERE candidate.id = p_room_id AND NOT EXISTS (SELECT 1 FROM public.ucat_live_call_rooms room WHERE room.id = candidate.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Call candidate unavailable' USING ERRCODE = 'PT409'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_request_cleanup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_request_cleanup(uuid) TO service_role;

CREATE FUNCTION public.ucat_live_call_claim_cleanup(p_limit integer DEFAULT 20)
RETURNS TABLE (candidate_id uuid, room_name text, lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 100 THEN RAISE EXCEPTION 'Invalid cleanup limit' USING ERRCODE = '22023'; END IF;
  UPDATE public.ucat_live_call_candidates candidate SET cleanup_requested_at = now()
  WHERE candidate.cleanup_requested_at IS NULL AND (
    candidate.expires_at <= now()
    OR (candidate.created_at < now() - interval '5 minutes' AND NOT EXISTS (SELECT 1 FROM public.ucat_live_call_rooms room WHERE room.id = candidate.id))
    OR NOT EXISTS (SELECT 1 FROM public.sessions session JOIN public.subjects subject ON subject.id = session.subject_id
      JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id AND delivery.online
      WHERE session.id = candidate.session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT')
    OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = candidate.session_id AND live.ended_at IS NOT NULL)
  );
  RETURN QUERY WITH claim AS (
    SELECT candidate.id FROM public.ucat_live_call_candidates candidate
    WHERE candidate.cleanup_requested_at IS NOT NULL AND candidate.cleanup_completed_at IS NULL
      AND candidate.cleanup_next_attempt_at <= now() AND (candidate.cleanup_lease_until IS NULL OR candidate.cleanup_lease_until < now())
    ORDER BY candidate.cleanup_requested_at, candidate.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  ) UPDATE public.ucat_live_call_candidates candidate
    SET cleanup_lease_until = now() + interval '30 seconds', cleanup_lease_token = gen_random_uuid(),
      cleanup_lease_confirmed = candidate.provider_created_at IS NOT NULL
    FROM claim WHERE candidate.id = claim.id
    RETURNING candidate.id, candidate.room_name, candidate.cleanup_lease_token;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_claim_cleanup(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_claim_cleanup(integer) TO service_role;

CREATE FUNCTION public.ucat_live_call_complete_cleanup(p_room_id uuid, p_lease_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.ucat_live_call_candidates candidate SET
    cleanup_completed_at = CASE WHEN candidate.cleanup_lease_confirmed OR candidate.expires_at <= now() THEN now() ELSE NULL END,
    cleanup_next_attempt_at = now() + interval '1 minute', cleanup_lease_until = NULL, cleanup_lease_token = NULL, cleanup_lease_confirmed = NULL
  WHERE candidate.id = p_room_id AND candidate.cleanup_lease_token = p_lease_token AND candidate.cleanup_completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Call cleanup lease unavailable' USING ERRCODE = 'PT409'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_complete_cleanup(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_complete_cleanup(uuid,uuid) TO service_role;

CREATE TABLE public.ucat_live_call_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  person_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('tutor', 'student')),
  room_id uuid NOT NULL REFERENCES public.ucat_live_call_candidates(id),
  revoked_at timestamptz,
  eject_completed_at timestamptz,
  eject_lease_until timestamptz,
  eject_lease_token uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ucat_live_call_identity_active ON public.ucat_live_call_identities (session_id, actor_user_id, role) WHERE revoked_at IS NULL;
ALTER TABLE public.ucat_live_call_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_call_identities FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_call_identity(p_actor_user_id uuid, p_session_id uuid, p_role text, p_room_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE person_id uuid; identity_id uuid;
BEGIN
  PERFORM 1 FROM public.sessions WHERE id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_media_actor(p_actor_user_id, p_session_id, p_role);
  IF p_role = 'tutor' THEN
    SELECT staff.id INTO person_id FROM public.sessions_staff assignment JOIN public.staff staff ON staff.id = assignment.staff_id
      WHERE assignment.session_id = p_session_id AND staff.user_id = p_actor_user_id AND NOT assignment.planned_absence FOR UPDATE OF assignment;
  ELSE
    SELECT student.id INTO person_id FROM public.sessions_students assignment JOIN public.students student ON student.id = assignment.student_id
      WHERE assignment.session_id = p_session_id AND student.user_id = p_actor_user_id FOR KEY SHARE OF assignment;
  END IF;
  IF person_id IS NULL THEN RAISE EXCEPTION 'Not present in this UCAT session' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.ucat_live_call_rooms room JOIN public.ucat_live_call_candidates candidate ON candidate.id = room.id AND candidate.cleanup_requested_at IS NULL
    WHERE room.session_id = p_session_id AND room.id = p_room_id AND room.expires_at > now();
  IF NOT FOUND THEN RAISE EXCEPTION 'Session call unavailable' USING ERRCODE = 'PT409'; END IF;
  UPDATE public.ucat_live_call_identities SET revoked_at = now()
    WHERE session_id = p_session_id AND actor_user_id = p_actor_user_id AND role = p_role AND revoked_at IS NULL AND room_id <> p_room_id;
  INSERT INTO public.ucat_live_call_identities (session_id, actor_user_id, person_id, role, room_id)
    VALUES (p_session_id, p_actor_user_id, person_id, p_role, p_room_id)
    ON CONFLICT (session_id, actor_user_id, role) WHERE revoked_at IS NULL DO UPDATE SET actor_user_id = EXCLUDED.actor_user_id
    RETURNING id INTO identity_id;
  RETURN identity_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_identity(uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_identity(uuid,uuid,text,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_call_roster_revoked()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'sessions_students' THEN
    UPDATE public.ucat_live_call_identities SET revoked_at = now()
    WHERE session_id = OLD.session_id AND person_id = OLD.student_id AND role = 'student' AND revoked_at IS NULL;
    DELETE FROM public.ucat_live_student_presence WHERE session_id = OLD.session_id AND student_id = OLD.student_id;
  ELSE
    UPDATE public.ucat_live_call_identities SET revoked_at = now()
    WHERE session_id = OLD.session_id AND person_id = OLD.staff_id AND role = 'tutor' AND revoked_at IS NULL;
    DELETE FROM public.ucat_live_session_presence WHERE session_id = OLD.session_id AND staff_id = OLD.staff_id;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_roster_revoked() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_call_student_removed AFTER DELETE ON public.sessions_students FOR EACH ROW EXECUTE FUNCTION public.ucat_live_call_roster_revoked();
CREATE TRIGGER ucat_live_call_tutor_removed AFTER DELETE ON public.sessions_staff FOR EACH ROW EXECUTE FUNCTION public.ucat_live_call_roster_revoked();
CREATE TRIGGER ucat_live_call_tutor_absent AFTER UPDATE OF planned_absence ON public.sessions_staff
FOR EACH ROW WHEN (NEW.planned_absence AND NOT OLD.planned_absence) EXECUTE FUNCTION public.ucat_live_call_roster_revoked();

CREATE FUNCTION public.ucat_live_call_claim_ejections(p_limit integer DEFAULT 20)
RETURNS TABLE (identity_id uuid, room_name text, lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 100 THEN RAISE EXCEPTION 'Invalid ejection limit' USING ERRCODE = '22023'; END IF;
  UPDATE public.ucat_live_call_identities identity SET revoked_at = now()
  WHERE identity.revoked_at IS NULL AND (
    NOT EXISTS (SELECT 1 FROM public.sessions session JOIN public.subjects subject ON subject.id = session.subject_id
      WHERE session.id = identity.session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL AND subject.name = 'UCAT')
    OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = identity.session_id AND live.ended_at IS NOT NULL)
    OR (identity.role = 'student' AND NOT EXISTS (
      SELECT 1 FROM public.sessions_students assignment JOIN public.students student ON student.id = assignment.student_id
      JOIN public.ucat_live_student_presence presence ON presence.session_id = assignment.session_id AND presence.student_id = assignment.student_id
      WHERE assignment.session_id = identity.session_id AND assignment.student_id = identity.person_id AND student.user_id = identity.actor_user_id
        AND presence.last_seen_at > now() - interval '35 seconds'))
    OR (identity.role = 'tutor' AND NOT EXISTS (
      SELECT 1 FROM public.sessions_staff assignment JOIN public.staff staff ON staff.id = assignment.staff_id
      JOIN public.ucat_live_session_presence presence ON presence.session_id = assignment.session_id AND presence.staff_id = assignment.staff_id
      WHERE assignment.session_id = identity.session_id AND assignment.staff_id = identity.person_id AND staff.user_id = identity.actor_user_id
        AND NOT assignment.planned_absence AND staff.role IN ('TUTOR', 'ADMINSTAFF') AND staff.status IN ('ACTIVE', 'TRIAL')
        AND presence.last_seen_at > now() - interval '35 seconds'))
  );
  RETURN QUERY WITH claim AS (
    SELECT identity.id FROM public.ucat_live_call_identities identity
    WHERE identity.revoked_at IS NOT NULL AND identity.eject_completed_at IS NULL
      AND (identity.eject_lease_until IS NULL OR identity.eject_lease_until < now())
    ORDER BY identity.revoked_at, identity.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  ), leased AS (
    UPDATE public.ucat_live_call_identities identity SET eject_lease_until = now() + interval '30 seconds', eject_lease_token = gen_random_uuid()
    FROM claim WHERE identity.id = claim.id RETURNING identity.id, identity.room_id, identity.eject_lease_token
  ) SELECT leased.id, CASE WHEN candidate.cleanup_completed_at IS NOT NULL THEN NULL ELSE candidate.room_name END, leased.eject_lease_token
    FROM leased JOIN public.ucat_live_call_candidates candidate ON candidate.id = leased.room_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_claim_ejections(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_claim_ejections(integer) TO service_role;

CREATE FUNCTION public.ucat_live_call_complete_ejection(p_identity_id uuid, p_lease_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.ucat_live_call_identities identity SET eject_completed_at = now(), eject_lease_until = NULL, eject_lease_token = NULL
  WHERE identity.id = p_identity_id AND identity.eject_lease_token = p_lease_token AND identity.eject_completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Call ejection lease unavailable' USING ERRCODE = 'PT409'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_complete_ejection(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_call_complete_ejection(uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_create_online_session(p_actor_user_id uuid, p_name text, p_start_at timestamptz, p_duration_minutes integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_staff_id uuid; v_subject_id uuid; v_session_id uuid := gen_random_uuid();
BEGIN
  SELECT id INTO v_staff_id FROM public.staff
    WHERE user_id = p_actor_user_id AND role IN ('TUTOR', 'ADMINSTAFF') AND status IN ('ACTIVE', 'TRIAL');
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'Not an active tutor' USING ERRCODE = '42501'; END IF;
  IF p_name IS NULL OR length(trim(p_name)) = 0 OR length(trim(p_name)) > 150
    OR p_start_at IS NULL OR NOT isfinite(p_start_at) OR p_duration_minutes IS NULL OR p_duration_minutes NOT BETWEEN 15 AND 180
  THEN RAISE EXCEPTION 'Invalid online session details' USING ERRCODE = '22023'; END IF;
  SELECT id INTO STRICT v_subject_id FROM public.subjects WHERE name = 'UCAT';
  INSERT INTO public.sessions (id, type, subject_id, long_name, short_name, start_at, end_at, schedule_origin)
    VALUES (v_session_id, 'CLASS', v_subject_id, trim(p_name), trim(p_name), p_start_at, p_start_at + make_interval(mins => p_duration_minutes), 'CUSTOM');
  INSERT INTO public.sessions_staff (session_id, staff_id, created_by) VALUES (v_session_id, v_staff_id, v_staff_id);
  INSERT INTO public.ucat_live_session_delivery (session_id, online, name) VALUES (v_session_id, true, trim(p_name));
  UPDATE public.sessions SET long_name = trim(p_name), short_name = trim(p_name) WHERE id = v_session_id;
  RETURN v_session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_create_online_session(uuid,text,timestamptz,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_create_online_session(uuid,text,timestamptz,integer) TO service_role;

CREATE FUNCTION public.ucat_live_preserve_online_session_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_name text;
BEGIN
  SELECT name INTO v_name FROM public.ucat_live_session_delivery WHERE session_id = NEW.id AND online;
  IF v_name IS NOT NULL THEN NEW.short_name := v_name; NEW.long_name := v_name; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_preserve_online_session_name() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER zz_ucat_live_preserve_online_session_name BEFORE UPDATE OF subject_id, start_at, end_at ON public.sessions
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_preserve_online_session_name();

CREATE FUNCTION public.ucat_live_call_presence_left()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'ucat_live_student_presence' THEN
    UPDATE public.ucat_live_call_identities SET revoked_at = now()
    WHERE session_id = OLD.session_id AND person_id = OLD.student_id AND role = 'student' AND revoked_at IS NULL;
  ELSE
    UPDATE public.ucat_live_call_identities SET revoked_at = now()
    WHERE session_id = OLD.session_id AND person_id = OLD.staff_id AND role = 'tutor' AND revoked_at IS NULL;
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_call_presence_left() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_call_student_left AFTER DELETE ON public.ucat_live_student_presence FOR EACH ROW EXECUTE FUNCTION public.ucat_live_call_presence_left();
CREATE TRIGGER ucat_live_call_tutor_left AFTER DELETE ON public.ucat_live_session_presence FOR EACH ROW EXECUTE FUNCTION public.ucat_live_call_presence_left();

CREATE TABLE public.ucat_live_student_question_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  block_id uuid NOT NULL REFERENCES public.ucat_live_session_blocks(id) ON DELETE CASCADE,
  module_block_id uuid,
  module_question_kind text CHECK (module_question_kind IS NULL OR module_question_kind IN ('question', 'question_stem')),
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  score_points numeric,
  total_points numeric,
  current_question_id uuid REFERENCES public.ucat_questions(id),
  responses jsonb NOT NULL DEFAULT '{}'::jsonb,
  marking_snapshot jsonb NOT NULL
);
CREATE UNIQUE INDEX ucat_live_direct_question_attempt_unique ON public.ucat_live_student_question_attempts (block_id, student_id) WHERE module_block_id IS NULL;
CREATE UNIQUE INDEX ucat_live_module_question_attempt_unique ON public.ucat_live_student_question_attempts (block_id, module_block_id, student_id) WHERE module_block_id IS NOT NULL;
ALTER TABLE public.ucat_live_student_question_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_question_attempts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_student_start_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  attempt public.ucat_live_student_question_attempts%ROWTYPE; frozen jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks WHERE session_id = p_session_id AND id = p_block_id AND resource_kind IN ('question', 'stem');
  IF NOT FOUND THEN RAISE EXCEPTION 'This block is not a question or stem' USING ERRCODE = '22023'; END IF;
  SELECT student.id INTO actor_id FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = p_session_id
  WHERE student.user_id = p_actor_user_id FOR KEY SHARE OF assignment;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT * INTO attempt FROM public.ucat_live_student_question_attempts WHERE block_id = p_block_id AND student_id = actor_id AND module_block_id IS NULL;
  IF NOT FOUND THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'question_id', question.id, 'response_type', question.response_type, 'answer_scheme', question.answer_scheme,
      'section_name', section.name, 'content_snapshot', public.ucat_question_content_snapshot(question.id),
      'options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.id, 'index', option.index, 'answer_key_value', option.answer_key_value)
        ORDER BY option.index, option.id) FROM public.question_answer_options option
        WHERE option.question_id = question.id AND option.deleted_at IS NULL), '[]'::jsonb)
    ) ORDER BY question.index, question.id), '[]'::jsonb) INTO frozen
    FROM public.ucat_questions question
    JOIN public.question_stems stem ON stem.id = question.question_stem_id AND stem.deleted_at IS NULL
    JOIN public.ucat_sections section ON section.id = stem.section_id
    WHERE question.deleted_at IS NULL AND ((block.resource_kind = 'question' AND question.id = block.resource_id)
      OR (block.resource_kind = 'stem' AND question.question_stem_id = block.resource_id));
    IF jsonb_array_length(frozen) = 0 THEN RAISE EXCEPTION 'This block has no available questions' USING ERRCODE = 'PT409'; END IF;
    INSERT INTO public.ucat_live_student_question_attempts (session_id, block_id, student_id, marking_snapshot)
    VALUES (p_session_id, p_block_id, actor_id, frozen) RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses,
    'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_start_questions(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_start_questions(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_questions_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE snapshot jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT attempt.marking_snapshot INTO snapshot
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.session_id = live.session_id
  JOIN public.students student ON student.id = attempt.student_id
  WHERE live.session_id = p_session_id AND live.ended_at IS NULL AND block.id = p_block_id
    AND block.resource_kind IN ('question', 'stem') AND student.user_id = p_actor_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions are not active or started' USING ERRCODE = 'PT409'; END IF;
  RETURN COALESCE((WITH frozen AS (
    SELECT question.value->'content_snapshot' AS content, question.ordinality AS position
    FROM jsonb_array_elements(snapshot) WITH ORDINALITY question(value, ordinality)
  ), stems AS (
    SELECT content->'stem' AS stem, min(position) AS position FROM frozen GROUP BY content->'stem'
  ) SELECT jsonb_agg(jsonb_build_object(
    'id', stems.stem->>'id', 'stem_text', stems.stem->'stemText', 'section_name', stems.stem->>'sectionName',
    'display_columns', stems.stem->'sectionDisplayColumns',
    'questions', (SELECT jsonb_agg(jsonb_build_object(
      'id', frozen.content->'question'->>'id', 'question_text', frozen.content->'question'->'questionText',
      'index', frozen.content->'question'->'index', 'response_type', frozen.content->'question'->>'responseType',
      'answer_scheme', frozen.content->'question'->>'answerScheme',
      'answer_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', option.value->>'id', 'answer_text', option.value->'answerText', 'index', option.value->'index') ORDER BY option.ordinality)
        FROM jsonb_array_elements(frozen.content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
    ) ORDER BY frozen.position) FROM frozen WHERE frozen.content->'stem' = stems.stem)
  ) ORDER BY stems.position) FROM stems), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_questions_content(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_questions_content(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_save_question_response(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid, p_response jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_question_attempts%ROWTYPE; question jsonb; scheme text; placements jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id IS NULL
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions have not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN RAISE EXCEPTION 'These questions are complete' USING ERRCODE = 'PT409'; END IF;
  SELECT value INTO question FROM jsonb_array_elements(attempt.marking_snapshot) WHERE value->>'question_id' = p_question_id::text;
  scheme := question->>'answer_scheme';
  IF question IS NULL OR jsonb_typeof(p_response) IS DISTINCT FROM 'object' OR octet_length(p_response::text) > 8192 THEN
    RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
  END IF;
  IF p_response->>'kind' = 'single_select' AND scheme IN ('single_choice', 'situational_judgement_rating') THEN
    IF (SELECT count(*) FROM jsonb_object_keys(p_response)) <> 2 OR NOT p_response ? 'selectedOptionId'
      OR (p_response->'selectedOptionId' <> 'null'::jsonb AND (jsonb_typeof(p_response->'selectedOptionId') <> 'string'
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = p_response->>'selectedOptionId'))) THEN
      RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
    END IF;
  ELSIF p_response->>'kind' = 'placement' AND scheme IN ('decision_making_binary_placement', 'situational_judgement_most_least') THEN
    placements := p_response->'placements';
    IF (SELECT count(*) FROM jsonb_object_keys(p_response)) <> 2 OR jsonb_typeof(placements) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(placements) entry WHERE jsonb_typeof(entry.value) <> 'string'
      OR (scheme = 'decision_making_binary_placement' AND entry.value #>> '{}' NOT IN ('yes', 'no'))
      OR (scheme = 'situational_judgement_most_least' AND entry.value #>> '{}' NOT IN ('most', 'least'))
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(question->'options') option WHERE option->>'id' = entry.key))
      OR (scheme = 'situational_judgement_most_least' AND EXISTS (SELECT 1 FROM jsonb_each_text(placements) entry GROUP BY entry.value HAVING count(*) > 1)) THEN
      RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid question response' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_question_attempts SET current_question_id = p_question_id,
    responses = jsonb_set(responses, ARRAY[p_question_id::text], p_response, true)
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses,
    'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_save_question_response(uuid, uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_save_question_response(uuid, uuid, uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_move_direct_question(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409'; END IF;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id IS NULL
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions have not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NOT NULL THEN RAISE EXCEPTION 'These questions are complete' USING ERRCODE = 'PT409'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE question->>'question_id' = p_question_id::text) THEN RAISE EXCEPTION 'Invalid question' USING ERRCODE = '22023'; END IF;
  UPDATE public.ucat_live_student_question_attempts SET current_question_id = p_question_id WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_move_direct_question(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_move_direct_question(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_finish_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id IS NULL
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'These questions have not been started' USING ERRCODE = 'PT409'; END IF;
  IF attempt.completed_at IS NULL AND (live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id) THEN
    RAISE EXCEPTION 'This block is not active' USING ERRCODE = 'PT409';
  END IF;
  IF attempt.completed_at IS NULL THEN UPDATE public.ucat_live_student_question_attempts SET completed_at = now() WHERE id = attempt.id RETURNING * INTO attempt; END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_finish_questions(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_finish_questions(uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_questions_marking(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id IS NULL;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'These questions are not complete' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('student_id', attempt.student_id, 'marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_questions_marking(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_questions_marking(uuid, uuid, uuid) TO service_role;


ALTER TABLE public.student_practice_sessions
  ADD COLUMN live_session_id uuid REFERENCES public.sessions(id),
  ADD COLUMN live_block_id uuid REFERENCES public.ucat_live_session_blocks(id);

CREATE OR REPLACE VIEW public.vstudent_ucat_live_completed_attempts WITH (security_barrier = true) AS
SELECT attempt.id, attempt.live_session_id FROM public.student_question_set_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL
UNION ALL
SELECT attempt.id, attempt.live_session_id FROM public.student_practice_sessions attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL;

ALTER TABLE public.student_question_attempts
  ADD COLUMN live_session_id uuid REFERENCES public.sessions(id),
  ADD COLUMN live_block_id uuid REFERENCES public.ucat_live_session_blocks(id),
  ADD COLUMN live_question_attempt_id uuid REFERENCES public.ucat_live_student_question_attempts(id);
CREATE UNIQUE INDEX student_question_attempts_live_question_idx ON public.student_question_attempts (live_question_attempt_id, question_id)
  WHERE live_question_attempt_id IS NOT NULL;

CREATE FUNCTION public.ucat_live_student_score_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_score numeric, p_total numeric, p_question_scores jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id IS NULL
  FOR UPDATE OF existing FOR KEY SHARE OF assignment;
  IF NOT FOUND OR attempt.completed_at IS NULL THEN RAISE EXCEPTION 'These questions are not complete' USING ERRCODE = 'PT409'; END IF;
  IF p_score IS NULL OR p_total IS NULL OR p_score < 0 OR p_total <= 0 OR p_score > p_total THEN RAISE EXCEPTION 'Invalid question scores' USING ERRCODE = '22023'; END IF;
  IF attempt.score_points IS NOT NULL AND (attempt.score_points <> p_score OR attempt.total_points <> p_total) THEN RAISE EXCEPTION 'The question score is already recorded' USING ERRCODE = 'PT409'; END IF;
  IF jsonb_typeof(p_question_scores) IS DISTINCT FROM 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(p_question_scores)) <> jsonb_array_length(attempt.marking_snapshot)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question WHERE jsonb_typeof(p_question_scores -> (question->>'question_id')) IS DISTINCT FROM 'number')
    OR EXISTS (SELECT 1 FROM jsonb_each_text(p_question_scores) WHERE value::numeric < 0)
    OR (SELECT COALESCE(sum(value::numeric), 0) FROM jsonb_each_text(p_question_scores)) <> p_score THEN
    RAISE EXCEPTION 'Invalid question scores' USING ERRCODE = '22023';
  END IF;
  IF attempt.score_points IS NULL THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.marking_snapshot) question
      WHERE (attempt.responses -> (question->>'question_id')->>'kind' = 'single_select' AND attempt.responses -> (question->>'question_id')->>'selectedOptionId' IS NOT NULL)
        OR (attempt.responses -> (question->>'question_id')->>'kind' = 'placement' AND jsonb_typeof(attempt.responses -> (question->>'question_id')->'placements') = 'object'
          AND attempt.responses -> (question->>'question_id')->'placements' <> '{}'::jsonb)) THEN
      INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, stems_snapshot, score_points, total_points, question_count, started_at, completed_at, unlimited, live_session_id, live_block_id)
      SELECT attempt.id, attempt.student_id, (first_question->'content_snapshot'->'stem'->>'sectionId')::uuid,
        CASE first_question->'content_snapshot'->'stem'->>'sectionNumber' WHEN '1' THEN 'verbal_reasoning' WHEN '2' THEN 'decision_making' WHEN '3' THEN 'quantitative_reasoning' WHEN '4' THEN 'situational_judgement' END,
        jsonb_build_array(jsonb_build_object(
          'id', first_question->'content_snapshot'->'stem'->>'id', 'questionSetId', '',
          'sectionName', first_question->'content_snapshot'->'stem'->>'sectionName',
          'sectionDisplayColumns', first_question->'content_snapshot'->'stem'->'sectionDisplayColumns',
          'stemText', '', 'stemJson', first_question->'content_snapshot'->'stem'->'stemText',
          'questions', (SELECT jsonb_agg(jsonb_build_object(
            'id', question->>'question_id', 'index', question->'content_snapshot'->'question'->'index',
            'questionText', '', 'questionJson', question->'content_snapshot'->'question'->'questionText',
            'responseType', question->'content_snapshot'->'question'->>'responseType',
            'answerScheme', question->>'answer_scheme',
            'answerExplanationJson', question->'content_snapshot'->'question'->'answerExplanation',
            'options', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', option->>'id', 'index', option->'index', 'text', '', 'textJson', option->'answerText', 'answerKeyValue', option->'answerKeyValue', 'answerExplanationJson', option->'answerExplanation') ORDER BY (option->>'index')::integer), '[]'::jsonb)
              FROM jsonb_array_elements(question->'content_snapshot'->'answerOptions') option)
          ) ORDER BY ord) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY AS questions(question, ord))
        )), p_score, p_total, jsonb_array_length(attempt.marking_snapshot), attempt.started_at, NULL, false, attempt.session_id, attempt.block_id
      FROM (SELECT attempt.marking_snapshot->0 AS first_question) snapshot;
    END IF;
    INSERT INTO public.student_question_attempts (student_id, student_practice_session_id, question_id, answer_snapshot, score, is_submitted, attempted_at, was_timed, mode, content_snapshot, live_session_id, live_block_id, live_question_attempt_id)
    SELECT attempt.student_id, attempt.id, (question->>'question_id')::uuid,
      jsonb_build_object('type', 'ucat_response_v1', 'questionId', question->>'question_id', 'answerScheme', question->>'answer_scheme', 'response', attempt.responses -> (question->>'question_id')),
      (p_question_scores ->> (question->>'question_id'))::numeric, true, attempt.started_at, false,
      CASE WHEN (SELECT resource_kind FROM public.ucat_live_session_blocks WHERE id = attempt.block_id) = 'stem' THEN 'question_stem' ELSE 'question' END,
      question->'content_snapshot', attempt.session_id, attempt.block_id, attempt.id
    FROM jsonb_array_elements(attempt.marking_snapshot) question
    WHERE (attempt.responses -> (question->>'question_id')->>'kind' = 'single_select' AND attempt.responses -> (question->>'question_id')->>'selectedOptionId' IS NOT NULL)
      OR (attempt.responses -> (question->>'question_id')->>'kind' = 'placement' AND jsonb_typeof(attempt.responses -> (question->>'question_id')->'placements') = 'object'
        AND attempt.responses -> (question->>'question_id')->'placements' <> '{}'::jsonb);
    UPDATE public.student_practice_sessions SET completed_at = attempt.completed_at WHERE id = attempt.id;
    UPDATE public.ucat_live_student_question_attempts SET score_points = p_score, total_points = p_total WHERE id = attempt.id RETURNING * INTO attempt;
  END IF;
  RETURN jsonb_build_object('id', attempt.id, 'started_at', attempt.started_at, 'completed_at', attempt.completed_at,
    'current_question_id', attempt.current_question_id, 'responses', attempt.responses, 'score_points', attempt.score_points, 'total_points', attempt.total_points);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_score_questions(uuid, uuid, uuid, numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_score_questions(uuid, uuid, uuid, numeric, numeric, jsonb) TO service_role;

CREATE OR REPLACE VIEW public.vtutor_ucat_live_student_work WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, block.position, block.resource_kind,
  COALESCE(set_attempt.set_content_snapshot->>'catalogName', trainer.name, block.resource_kind) AS label,
  CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.completed_at IS NOT NULL WHEN question_attempt.id IS NOT NULL THEN question_attempt.completed_at IS NOT NULL ELSE (trainer_attempt.state->>'isCompleted')::boolean END AS completed,
  CASE WHEN set_attempt.id IS NOT NULL THEN set_attempt.score_points WHEN question_attempt.id IS NOT NULL THEN question_attempt.score_points ELSE (trainer_attempt.state->'attempt'->>'score')::numeric END AS score,
  COALESCE(set_attempt.total_points, question_attempt.total_points) AS total
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id
JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
LEFT JOIN public.ucat_live_student_set_attempts set_attempt ON set_attempt.block_id = block.id AND set_attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_question_attempts question_attempt ON question_attempt.block_id = block.id AND question_attempt.student_id = roster.student_id AND question_attempt.module_block_id IS NULL
LEFT JOIN public.ucat_live_student_trainer_attempts trainer_attempt ON trainer_attempt.block_id = block.id AND trainer_attempt.student_id = roster.student_id
LEFT JOIN public.ucat_skill_trainers trainer ON block.resource_kind = 'skill-trainer' AND trainer.id = block.resource_id
WHERE set_attempt.id IS NOT NULL OR question_attempt.id IS NOT NULL OR trainer_attempt.student_id IS NOT NULL;

CREATE FUNCTION public.ucat_live_question_review_payload(p_student_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  SELECT jsonb_build_object('questions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'position', question.ordinality, 'content', question.value->'content_snapshot', 'response', attempt.responses->(question.value->>'question_id')
  ) ORDER BY question.ordinality) FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE attempt.completed_at IS NOT NULL OR (attempt.responses->(question.value->>'question_id')->>'kind' = 'single_select'
      AND jsonb_typeof(attempt.responses->(question.value->>'question_id')->'selectedOptionId') = 'string')
      OR (attempt.responses->(question.value->>'question_id')->>'kind' = 'placement'
      AND attempt.responses->(question.value->>'question_id')->'placements' <> '{}'::jsonb)), '[]'::jsonb))
  INTO result FROM public.ucat_live_student_question_attempts attempt
  WHERE attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.student_id = p_student_id AND attempt.module_block_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No question attempt for this block' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_question_review_payload(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_question_review_payload(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_questions_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_id uuid;
BEGIN
  PERFORM public.ucat_live_student_review(p_actor_user_id, p_session_id);
  SELECT id INTO student_id FROM public.students WHERE user_id = p_actor_user_id;
  RETURN public.ucat_live_question_review_payload(student_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_questions_review(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_questions_review(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_tutor_questions_review(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_user_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
      AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence
  ) THEN
    RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501';
  END IF;
  SELECT student.user_id INTO student_user_id FROM public.sessions_students assignment
    JOIN public.students student ON student.id = assignment.student_id
    WHERE assignment.session_id = p_session_id AND assignment.student_id = p_student_id;
  IF student_user_id IS NULL THEN RAISE EXCEPTION 'Student not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN public.ucat_live_student_questions_review(student_user_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_questions_review(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_questions_review(uuid,uuid,uuid,uuid) TO service_role;


ALTER TABLE public.ucat_live_student_question_attempts
  ADD COLUMN current_score_points numeric,
  ADD COLUMN current_correct_count integer,
  ADD COLUMN current_score_responses jsonb;

CREATE FUNCTION public.ucat_live_student_questions_current_score_input(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE attempt public.ucat_live_student_question_attempts%ROWTYPE;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT existing.* INTO attempt FROM public.ucat_live_student_question_attempts existing
  JOIN public.students student ON student.id = existing.student_id
  JOIN public.sessions_students assignment ON assignment.student_id = student.id AND assignment.session_id = existing.session_id
  JOIN public.ucat_live_sessions live ON live.session_id = existing.session_id AND live.active_block_id = existing.block_id AND live.ended_at IS NULL
  WHERE existing.session_id = p_session_id AND existing.block_id = p_block_id AND student.user_id = p_actor_user_id AND existing.module_block_id IS NULL AND existing.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Live questions unavailable' USING ERRCODE = 'PT409'; END IF;
  RETURN jsonb_build_object('marking_snapshot', attempt.marking_snapshot, 'responses', attempt.responses);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_questions_current_score_input(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_questions_current_score_input(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_questions_record_current_score(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_responses jsonb, p_score numeric, p_correct_count integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  IF p_score IS NULL OR p_score < 0 OR p_correct_count IS NULL OR p_correct_count < 0 OR jsonb_typeof(p_responses) IS DISTINCT FROM 'object' OR p_correct_count > (SELECT count(*) FROM jsonb_object_keys(p_responses)) THEN
    RAISE EXCEPTION 'Invalid live score' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ucat_live_student_question_attempts attempt SET current_score_points = p_score, current_correct_count = p_correct_count, current_score_responses = p_responses
  FROM public.students student, public.sessions_students assignment, public.ucat_live_sessions live
  WHERE attempt.student_id = student.id AND student.user_id = p_actor_user_id
    AND assignment.student_id = student.id AND assignment.session_id = attempt.session_id
    AND live.session_id = attempt.session_id AND live.active_block_id = attempt.block_id AND live.ended_at IS NULL
    AND attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.module_block_id IS NULL AND attempt.completed_at IS NULL AND attempt.responses = p_responses;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_questions_record_current_score(uuid,uuid,uuid,jsonb,numeric,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_questions_record_current_score(uuid,uuid,uuid,jsonb,numeric,integer) TO service_role;

CREATE OR REPLACE VIEW public.vtutor_ucat_live_student_set_progress WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0) AS answered_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END AS question_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality
    FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END AS question_position,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END AS score_points,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END AS correct_count,
  attempt.total_points,
  (presence.last_seen_at > now() - interval '35 seconds') IS TRUE AS present
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'set'
LEFT JOIN public.ucat_live_student_set_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0),
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END,
  attempt.total_points, (presence.last_seen_at > now() - interval '35 seconds') IS TRUE
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind IN ('question', 'stem')
LEFT JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id;

CREATE FUNCTION public.ucat_live_tutor_current_questions(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions session
    JOIN public.subjects subject ON subject.id = session.subject_id
    JOIN public.sessions_staff assignment ON assignment.session_id = session.id
    JOIN public.staff tutor ON tutor.id = assignment.staff_id
    JOIN public.ucat_live_session_presence presence ON presence.session_id = session.id AND presence.staff_id = tutor.id
    JOIN public.sessions_students roster ON roster.session_id = session.id
    WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
      AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id AND tutor.role IN ('TUTOR', 'ADMINSTAFF')
      AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence AND presence.last_seen_at > now() - interval '35 seconds' AND roster.student_id = p_student_id)
  THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL)
  THEN RAISE EXCEPTION 'The live session is not active' USING ERRCODE = 'PT409'; END IF;
  RETURN public.ucat_live_question_review_payload(p_student_id, p_session_id, p_block_id);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_tutor_current_questions(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_current_questions(uuid,uuid,uuid,uuid) TO service_role;

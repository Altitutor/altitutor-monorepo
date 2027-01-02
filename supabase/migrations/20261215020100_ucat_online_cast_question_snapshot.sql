CREATE TABLE public.ucat_online_cast_state (
  session_id uuid PRIMARY KEY REFERENCES public.ucat_live_sessions(session_id) ON DELETE CASCADE,
  generation bigint NOT NULL CHECK (generation > 0),
  block_id uuid NOT NULL,
  session_revision bigint NOT NULL,
  presenter_user_id uuid NOT NULL,
  question_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  projection jsonb NOT NULL,
  option_ids jsonb NOT NULL,
  ink jsonb NOT NULL DEFAULT '[]'::jsonb
);
ALTER TABLE public.ucat_online_cast_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_online_cast_state FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_online_cast_broadcast() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RETURN NULL; END IF;
  PERFORM realtime.send('{}'::jsonb, 'changed', 'ucat-online-cast:' || NEW.session_id, true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_broadcast() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_online_cast_changed AFTER INSERT OR UPDATE ON public.ucat_online_cast_state
FOR EACH ROW EXECUTE FUNCTION public.ucat_online_cast_broadcast();

CREATE FUNCTION public.ucat_online_cast_rich_without_images(p_node jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE clean jsonb; children jsonb;
BEGIN
  clean := public.ucat_live_cast_rich_document(p_node);
  IF clean IS NULL THEN RETURN NULL; END IF;
  IF clean->>'type' = 'image' THEN RETURN jsonb_build_object('type', 'text', 'text', '[Image unavailable]'); END IF;
  IF jsonb_typeof(clean->'content') = 'array' THEN
    SELECT COALESCE(jsonb_agg(child.value ORDER BY source.ordinality) FILTER (WHERE child.value IS NOT NULL), '[]'::jsonb) INTO children
    FROM jsonb_array_elements(clean->'content') WITH ORDINALITY source(value, ordinality)
    CROSS JOIN LATERAL (SELECT public.ucat_online_cast_rich_without_images(source.value) AS value) child;
    clean := jsonb_set(clean, '{content}', children);
  END IF;
  RETURN clean;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_rich_without_images(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_online_cast_present_question(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_question_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live public.ucat_live_sessions%ROWTYPE; block public.ucat_live_session_blocks%ROWTYPE;
  content jsonb; projection jsonb; next_generation bigint;
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501'; END IF;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO live FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'tutor') IS DISTINCT FROM true
      OR live.session_id IS NULL OR live.ended_at IS NOT NULL OR live.active_block_id IS DISTINCT FROM p_block_id THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO block FROM public.ucat_live_session_blocks
  WHERE id = p_block_id AND session_id = p_session_id AND resource_kind IN ('question', 'stem', 'set', 'mock');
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
    'stemRich', public.ucat_online_cast_rich_without_images(content->'stem'->'stemText'),
    'promptRich', public.ucat_online_cast_rich_without_images(content->'question'->'questionText'),
    'optionsRich', COALESCE((SELECT jsonb_agg(public.ucat_online_cast_rich_without_images(option.value->'answerText') ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
  );
  INSERT INTO public.ucat_online_cast_state (session_id, generation, block_id, session_revision, presenter_user_id, question_id, projection, option_ids)
  VALUES (p_session_id, 1, p_block_id, live.revision, p_actor_user_id, p_question_id, projection,
    COALESCE((SELECT jsonb_agg(option.value->>'id' ORDER BY option.ordinality)
      FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb))
  ON CONFLICT (session_id) DO UPDATE SET generation = public.ucat_online_cast_state.generation + 1,
    block_id = EXCLUDED.block_id, session_revision = EXCLUDED.session_revision,
    presenter_user_id = EXCLUDED.presenter_user_id, question_id = EXCLUDED.question_id,
    active = true, projection = EXCLUDED.projection, option_ids = EXCLUDED.option_ids, ink = '[]'::jsonb
  RETURNING generation INTO next_generation;
  RETURN next_generation;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_present_question(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_present_question(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_online_cast_student_snapshot(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE state public.ucat_online_cast_state%ROWTYPE;
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.students student WHERE student.user_id = p_actor_user_id AND student.ucat_signup_completed_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.staff staff WHERE staff.user_id = p_actor_user_id AND staff.role IN ('TUTOR', 'ADMINSTAFF') AND staff.status IN ('ACTIVE', 'TRIAL')) THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = '42501';
  END IF;
  IF public.ucat_live_call_mode(p_actor_user_id, p_session_id, 'student') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Online cast unavailable' USING ERRCODE = 'PT409';
  END IF;
  SELECT cast_state.* INTO state
  FROM public.ucat_online_cast_state cast_state JOIN public.ucat_live_sessions live ON live.session_id = cast_state.session_id
  WHERE cast_state.session_id = p_session_id AND cast_state.active AND live.ended_at IS NULL
    AND live.active_block_id = cast_state.block_id AND live.revision = cast_state.session_revision;
  IF state.session_id IS NULL THEN RETURN jsonb_build_object('status', 'waiting'); END IF;
  BEGIN
    IF public.ucat_live_call_mode(state.presenter_user_id, p_session_id, 'tutor') IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('status', 'waiting');
    END IF;
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE 'PT409' THEN
    RETURN jsonb_build_object('status', 'waiting');
  END;
  RETURN jsonb_build_object('status', 'presented', 'generation', state.generation,
    'blockId', state.block_id, 'revision', state.session_revision, 'questionId', state.question_id, 'content', state.projection,
    'ink', jsonb_build_object('generation', state.generation, 'blockId', state.block_id, 'questionId', state.question_id, 'strokes', state.ink));
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_student_snapshot(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_student_snapshot(uuid,uuid) TO service_role;

CREATE FUNCTION public.ucat_online_cast_invalidate_presenter() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.last_seen_at <= now() - interval '35 seconds' THEN
    UPDATE public.ucat_online_cast_state SET active = false, generation = generation + 1, ink = '[]'::jsonb
    WHERE session_id = OLD.session_id AND active AND presenter_user_id = (SELECT user_id FROM public.staff WHERE id = OLD.staff_id);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_invalidate_presenter() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_online_cast_presenter_departure AFTER DELETE OR UPDATE OF last_seen_at ON public.ucat_live_session_presence
FOR EACH ROW EXECUTE FUNCTION public.ucat_online_cast_invalidate_presenter();

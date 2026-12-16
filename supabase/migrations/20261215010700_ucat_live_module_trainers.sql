CREATE TABLE public.ucat_live_module_trainer_queues (
  block_id uuid NOT NULL REFERENCES public.ucat_live_session_blocks(id) ON DELETE CASCADE,
  module_block_id uuid NOT NULL,
  trainer_id uuid NOT NULL REFERENCES public.ucat_skill_trainers(id),
  item_ids uuid[] NOT NULL,
  PRIMARY KEY (block_id, module_block_id)
);
ALTER TABLE public.ucat_live_module_trainer_queues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_module_trainer_queues FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_snapshot_module_trainers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.resource_kind = 'learning-module' THEN
    INSERT INTO public.ucat_live_module_trainer_queues (block_id, module_block_id, trainer_id, item_ids)
    SELECT NEW.id, item.id, item.skill_trainer_id, ARRAY(
      SELECT trainer_item.id FROM public.ucat_skill_trainer_items trainer_item
      JOIN public.ucat_skill_trainers trainer ON trainer.id = trainer_item.skill_trainer_id AND trainer.is_enabled
      WHERE trainer_item.skill_trainer_id = item.skill_trainer_id AND trainer_item.approval_status = 'approved'
        AND trainer_item.is_active AND trainer_item.deleted_at IS NULL ORDER BY random()
    )
    FROM public.ucat_learning_module_blocks item
    WHERE item.learning_module_id = NEW.resource_id AND item.block_type = 'skill_trainer'
      AND item.deleted_at IS NULL AND item.skill_trainer_id IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_snapshot_module_trainers() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ucat_live_snapshot_module_trainers AFTER INSERT ON public.ucat_live_session_blocks
FOR EACH ROW EXECUTE FUNCTION public.ucat_live_snapshot_module_trainers();

CREATE TABLE public.ucat_live_student_module_trainer_attempts (
  session_id uuid NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  block_id uuid NOT NULL,
  module_block_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  state jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0,
  PRIMARY KEY (block_id, module_block_id, student_id),
  FOREIGN KEY (block_id, module_block_id) REFERENCES public.ucat_live_module_trainer_queues(block_id, module_block_id) ON DELETE CASCADE
);
ALTER TABLE public.ucat_live_student_module_trainer_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_student_module_trainer_attempts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_live_student_module_trainer_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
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
      FROM unnest(queue.item_ids) WITH ORDINALITY selected(id, position)
      JOIN public.ucat_skill_trainer_items item ON item.id = selected.id), '[]'::jsonb)) INTO result
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = block.id AND queue.module_block_id = p_module_block_id
  JOIN public.ucat_skill_trainers trainer ON trainer.id = queue.trainer_id
  JOIN public.ucat_skill_trainer_config config ON config.skill_trainer_id = trainer.id
  WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
    AND block.id = p_block_id AND block.resource_kind = 'learning-module';
  IF NOT FOUND THEN RAISE EXCEPTION 'This trainer is not active' USING ERRCODE = 'PT409'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_trainer_content(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_trainer_content(uuid, uuid, uuid, uuid) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_trainer_start(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_initial_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; current_state jsonb;
BEGIN
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_module_trainer_content(p_actor_user_id, p_session_id, p_block_id, p_module_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  INSERT INTO public.ucat_live_student_module_trainer_attempts(session_id, block_id, module_block_id, student_id, state)
    VALUES (p_session_id, p_block_id, p_module_block_id, actor_id, p_initial_state) ON CONFLICT (block_id, module_block_id, student_id) DO NOTHING;
  SELECT state INTO current_state FROM public.ucat_live_student_module_trainer_attempts
    WHERE block_id = p_block_id AND module_block_id = p_module_block_id AND student_id = actor_id;
  RETURN current_state;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_trainer_start(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_trainer_start(uuid,uuid,uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_student_module_trainer_save(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid, p_expected_version integer, p_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid; saved jsonb;
BEGIN
  PERFORM 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id FOR UPDATE;
  PERFORM public.ucat_live_student_module_trainer_content(p_actor_user_id, p_session_id, p_block_id, p_module_block_id);
  SELECT id INTO actor_id FROM public.students WHERE user_id = p_actor_user_id;
  UPDATE public.ucat_live_student_module_trainer_attempts SET state = p_state, version = version + 1
  WHERE block_id = p_block_id AND module_block_id = p_module_block_id AND session_id = p_session_id AND student_id = actor_id AND version = p_expected_version
    AND ((state->'attempt'->>'ends_at')::timestamptz > clock_timestamp() OR (p_state->>'isCompleted')::boolean IS TRUE)
  RETURNING state INTO saved;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trainer attempt changed' USING ERRCODE = 'PT409'; END IF;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_trainer_save(uuid,uuid,uuid,uuid,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_trainer_save(uuid,uuid,uuid,uuid,integer,jsonb) TO service_role;

CREATE FUNCTION public.ucat_live_module_trainer_preview(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid, p_module_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE selection uuid[];
BEGIN
  SELECT queue.item_ids INTO selection
  FROM public.ucat_live_module_trainer_queues queue
  JOIN public.ucat_live_session_blocks block ON block.id = queue.block_id
  JOIN public.sessions session ON session.id = block.session_id
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  WHERE block.id = p_block_id AND block.session_id = p_session_id AND block.resource_kind = 'learning-module'
    AND queue.module_block_id = p_module_block_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL') AND NOT assignment.planned_absence;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', item.id, 'content', item.content) ORDER BY selected.position)
    FROM unnest(selection) WITH ORDINALITY selected(id, position)
    JOIN public.ucat_skill_trainer_items item ON item.id = selected.id), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_module_trainer_preview(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_module_trainer_preview(uuid, uuid, uuid, uuid) TO service_role;

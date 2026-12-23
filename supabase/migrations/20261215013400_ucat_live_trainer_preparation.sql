ALTER TABLE public.ucat_live_student_trainer_attempts ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE public.ucat_live_student_module_trainer_attempts ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

CREATE FUNCTION public.ucat_preparation_skill_trainer_activities(p_student_id uuid)
RETURNS TABLE (id uuid, student_id uuid, skill_trainer_id uuid, started_at timestamptz, completed_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT attempt.id, attempt.student_id, attempt.skill_trainer_id, attempt.started_at, attempt.completed_at
  FROM public.student_skill_trainer_attempts attempt WHERE attempt.student_id = p_student_id
  UNION ALL
  SELECT attempt.id, attempt.student_id, block.resource_id,
    (attempt.state->'attempt'->>'started_at')::timestamptz,
    (attempt.state->'attempt'->>'completed_at')::timestamptz
  FROM public.ucat_live_student_trainer_attempts attempt
  JOIN public.ucat_live_session_blocks block ON block.id = attempt.block_id
  WHERE attempt.student_id = p_student_id AND attempt.state->>'isCompleted' = 'true'
    AND attempt.state->'attempt'->>'completed_at' IS NOT NULL
  UNION ALL
  SELECT attempt.id, attempt.student_id, queue.trainer_id,
    (attempt.state->'attempt'->>'started_at')::timestamptz,
    (attempt.state->'attempt'->>'completed_at')::timestamptz
  FROM public.ucat_live_student_module_trainer_attempts attempt
  JOIN public.ucat_live_module_trainer_queues queue ON queue.block_id = attempt.block_id AND queue.module_block_id = attempt.module_block_id
  WHERE attempt.student_id = p_student_id AND attempt.state->>'isCompleted' = 'true'
    AND attempt.state->'attempt'->>'completed_at' IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.ucat_preparation_skill_trainer_activities(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_preparation_skill_trainer_activities(uuid) TO service_role;

CREATE FUNCTION public.enqueue_completed_ucat_live_trainer_refresh()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF COALESCE(OLD.state->>'isCompleted', 'false') <> 'true'
    AND NEW.state->>'isCompleted' = 'true' AND NEW.state->'attempt'->>'completed_at' IS NOT NULL THEN
    PERFORM public.enqueue_ucat_preparation_refresh(NEW.student_id, 'activity_completed');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_completed_ucat_live_trainer_refresh() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER enqueue_completed_ucat_live_trainer_refresh AFTER UPDATE OF state ON public.ucat_live_student_trainer_attempts FOR EACH ROW EXECUTE FUNCTION public.enqueue_completed_ucat_live_trainer_refresh();
CREATE TRIGGER enqueue_completed_ucat_live_module_trainer_refresh AFTER UPDATE OF state ON public.ucat_live_student_module_trainer_attempts FOR EACH ROW EXECUTE FUNCTION public.enqueue_completed_ucat_live_trainer_refresh();

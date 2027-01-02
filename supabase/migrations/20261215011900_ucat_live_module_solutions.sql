CREATE OR REPLACE FUNCTION public.ucat_live_student_module_content(p_actor_user_id uuid, p_session_id uuid, p_block_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT jsonb_build_object(
    'title', module.title,
    'description', module.description,
    'blocks', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', item.id,
      'learning_module_id', item.learning_module_id,
      'block_type', item.block_type,
      'index', item.index,
      'require_completion_before_next', item.require_completion_before_next,
      'content', CASE WHEN item.block_type IN ('video', 'file') OR (item.block_type = 'text' AND item.previous_type NOT IN ('question', 'question_stem')) OR (item.block_type = 'text' AND item.previous_type IS NULL) OR (item.block_type = 'text' AND EXISTS (SELECT 1 FROM public.ucat_live_student_question_attempts attempt JOIN public.students student ON student.id = attempt.student_id WHERE student.user_id = p_actor_user_id AND attempt.session_id = p_session_id AND attempt.block_id = p_block_id AND attempt.module_block_id = item.previous_id AND attempt.completed_at IS NOT NULL)) THEN item.content ELSE NULL END,
      'question_stem_id', item.question_stem_id,
      'question_id', item.question_id,
      'file_id', item.file_id,
      'skill_trainer_id', item.skill_trainer_id
    ) ORDER BY item.index, item.id)
    FROM (SELECT source.*, lag(source.block_type) OVER (ORDER BY source.index, source.id) AS previous_type, lag(source.id) OVER (ORDER BY source.index, source.id) AS previous_id
      FROM public.ucat_learning_module_blocks source
      WHERE source.learning_module_id = module.id AND source.deleted_at IS NULL) item), '[]'::jsonb)
  ) INTO result
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.session_id = live.session_id
  JOIN public.ucat_learning_modules module ON module.id = block.resource_id
  WHERE live.session_id = p_session_id AND live.started_at IS NOT NULL AND live.ended_at IS NULL
    AND block.id = p_block_id AND block.resource_kind = 'learning-module'
    AND module.kind = 'lesson' AND module.deleted_at IS NULL;
  IF result IS NULL THEN
    RAISE EXCEPTION 'Live learning module unavailable' USING ERRCODE = 'PT409';
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_module_content(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_module_content(uuid, uuid, uuid) TO service_role;

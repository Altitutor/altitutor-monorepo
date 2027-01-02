CREATE FUNCTION public.ucat_live_student_block_labels(p_actor_user_id uuid, p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE labels jsonb;
BEGIN
  PERFORM public.ucat_live_student_state(p_actor_user_id, p_session_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', block.id,
    'label', COALESCE(NULLIF(btrim(CASE block.resource_kind
      WHEN 'learning-module' THEN (SELECT module.title FROM public.ucat_learning_modules module WHERE module.id = block.resource_id)
      WHEN 'skill-trainer' THEN (SELECT trainer.name FROM public.ucat_skill_trainers trainer WHERE trainer.id = block.resource_id)
      WHEN 'set' THEN public.ucat_question_set_catalog_name(block.resource_id)
      WHEN 'mock' THEN public.ucat_mock_catalog_name(block.resource_id)
      WHEN 'question' THEN (SELECT left(jsonb_path_query_first(question.question_text, '$.**.text') #>> '{}', 120) FROM public.ucat_questions question WHERE question.id = block.resource_id)
      WHEN 'stem' THEN (SELECT left(jsonb_path_query_first(stem.stem_text, '$.**.text') #>> '{}', 120) FROM public.question_stems stem WHERE stem.id = block.resource_id)
    END), ''), CASE block.resource_kind
      WHEN 'learning-module' THEN 'Learning module'
      WHEN 'skill-trainer' THEN 'Skill trainer'
      WHEN 'set' THEN 'Set'
      WHEN 'mock' THEN 'Mock'
      WHEN 'question' THEN 'Question'
      ELSE 'Question stem'
    END)
  ) ORDER BY block.position), '[]'::jsonb) INTO labels
  FROM public.ucat_live_sessions live
  JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
  WHERE live.session_id = p_session_id AND live.ended_at IS NULL;
  RETURN labels;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_student_block_labels(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_student_block_labels(uuid, uuid) TO service_role;

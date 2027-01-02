ALTER FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) RENAME TO ucat_live_cast_presented_source_without_question_revision;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source_without_question_revision(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.ucat_live_cast_presented_source(p_actor_user_id uuid,p_session_id uuid,p_generation bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE source jsonb; content jsonb; projection jsonb; option_ids jsonb;
BEGIN
  source := public.ucat_live_cast_presented_source_without_question_revision(p_actor_user_id,p_session_id,p_generation);
  IF source->>'sourceKind' = 'question' THEN
    content := public.ucat_question_content_snapshot((source->>'itemId')::uuid);
    projection := jsonb_build_object(
      'stem', public.ucat_live_cast_plain_text(content->'stem'->'stemText'),
      'prompt', public.ucat_live_cast_plain_text(content->'question'->'questionText'),
      'options', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_plain_text(option.value->'answerText') ORDER BY option.ordinality) FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb),
      'stemRich', public.ucat_live_cast_rich_document(content->'stem'->'stemText'),
      'promptRich', public.ucat_live_cast_rich_document(content->'question'->'questionText'),
      'optionsRich', COALESCE((SELECT jsonb_agg(public.ucat_live_cast_rich_document(option.value->'answerText') ORDER BY option.ordinality) FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality)), '[]'::jsonb)
    );
    SELECT COALESCE(jsonb_agg(option.value->'id' ORDER BY option.ordinality), '[]'::jsonb) INTO option_ids FROM jsonb_array_elements(content->'answerOptions') WITH ORDINALITY option(value, ordinality);
    IF content IS NULL OR source->'projection' IS DISTINCT FROM projection OR source->'optionIds' IS DISTINCT FROM option_ids THEN
      RAISE EXCEPTION 'Cast is no longer current' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  RETURN source;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_cast_presented_source(uuid,uuid,bigint) TO service_role;

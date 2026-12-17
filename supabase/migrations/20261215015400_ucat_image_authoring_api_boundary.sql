REVOKE ALL ON FUNCTION public.tutor_ucat_replace_learning_module_blocks(uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tutor_ucat_replace_learning_module_blocks_with_live_images(uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tutor_ucat_upsert_skill_trainer_item(uuid,uuid,jsonb,uuid,boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tutor_ucat_upsert_skill_trainer_item_with_live_images(uuid,uuid,jsonb,uuid,boolean,uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.ucat_api_replace_learning_module_blocks(p_actor_user_id uuid,p_module_id uuid,p_blocks jsonb,p_with_image_drafts boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_sub text := current_setting('request.jwt.claim.sub',true); previous_claims text := current_setting('request.jwt.claims',true);
BEGIN
  IF p_actor_user_id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  PERFORM set_config('request.jwt.claim.sub',p_actor_user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor_user_id,'role','authenticated')::text,true);
  IF NOT public.is_ucat_tutor() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_with_image_drafts IS TRUE THEN
    PERFORM public.tutor_ucat_replace_learning_module_blocks_with_live_images(p_module_id,p_blocks);
  ELSE
    PERFORM public.tutor_ucat_replace_learning_module_blocks(p_module_id,p_blocks);
  END IF;
  PERFORM set_config('request.jwt.claim.sub',COALESCE(previous_sub,''),true);
  PERFORM set_config('request.jwt.claims',COALESCE(previous_claims,''),true);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('request.jwt.claim.sub',COALESCE(previous_sub,''),true);
  PERFORM set_config('request.jwt.claims',COALESCE(previous_claims,''),true);
  RAISE;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_api_replace_learning_module_blocks(uuid,uuid,jsonb,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_api_replace_learning_module_blocks(uuid,uuid,jsonb,boolean) TO service_role;

CREATE FUNCTION public.ucat_api_upsert_skill_trainer_item(p_actor_user_id uuid,p_item_id uuid,p_skill_trainer_id uuid,p_content jsonb,p_source_question_stem_id uuid,p_is_active boolean,p_with_image_draft boolean,p_draft_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_sub text := current_setting('request.jwt.claim.sub',true); previous_claims text := current_setting('request.jwt.claims',true); result uuid;
BEGIN
  IF p_actor_user_id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  PERFORM set_config('request.jwt.claim.sub',p_actor_user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_actor_user_id,'role','authenticated')::text,true);
  IF NOT public.is_ucat_tutor() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_with_image_draft IS TRUE THEN
    result := public.tutor_ucat_upsert_skill_trainer_item_with_live_images(p_item_id,p_skill_trainer_id,p_content,p_source_question_stem_id,p_is_active,p_draft_id);
  ELSE
    result := public.tutor_ucat_upsert_skill_trainer_item(p_item_id,p_skill_trainer_id,p_content,p_source_question_stem_id,p_is_active);
  END IF;
  PERFORM set_config('request.jwt.claim.sub',COALESCE(previous_sub,''),true);
  PERFORM set_config('request.jwt.claims',COALESCE(previous_claims,''),true);
  RETURN result;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('request.jwt.claim.sub',COALESCE(previous_sub,''),true);
  PERFORM set_config('request.jwt.claims',COALESCE(previous_claims,''),true);
  RAISE;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_api_upsert_skill_trainer_item(uuid,uuid,uuid,jsonb,uuid,boolean,boolean,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_api_upsert_skill_trainer_item(uuid,uuid,uuid,jsonb,uuid,boolean,boolean,uuid) TO service_role;

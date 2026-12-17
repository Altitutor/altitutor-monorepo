CREATE TABLE public.ucat_live_authored_image_links (
  source_kind text NOT NULL CHECK (source_kind IN ('lesson','trainer')),
  source_id uuid NOT NULL,
  file_id uuid NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  PRIMARY KEY (source_kind,source_id,file_id)
);
ALTER TABLE public.ucat_live_authored_image_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_authored_image_links FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_live_sync_authored_image_links(p_kind text, p_source_id uuid, p_draft_id uuid, p_document jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; file_ids text[];
BEGIN
  actor := public.current_tutor_id();
  IF actor IS NULL OR p_source_id IS NULL OR p_draft_id IS NULL OR p_kind NOT IN ('lesson','trainer') THEN RAISE EXCEPTION 'Image draft unavailable' USING ERRCODE='22023'; END IF;
  SELECT COALESCE(array_agg(DISTINCT image->'attrs'->>'fileId') FILTER (WHERE image->'attrs'->>'fileId' IS NOT NULL),ARRAY[]::text[])
  INTO file_ids FROM jsonb_path_query(p_document,'$.** ? (@.type == "image")') image;
  DELETE FROM public.ucat_live_authored_image_links link
  WHERE link.source_kind=p_kind AND link.source_id=p_source_id AND NOT (link.file_id::text = ANY(file_ids));
  WITH claimed AS (
    UPDATE public.ucat_live_image_upload_receipts receipt SET claimed_source_id=p_source_id
    FROM public.files file
    WHERE file.id=receipt.file_id AND receipt.uploader_id=actor AND receipt.draft_id=p_draft_id AND receipt.source_kind=p_kind
      AND receipt.claimed_source_id IS NULL AND file.id::text = ANY(file_ids)
      AND file.created_by=actor AND file.deleted_at IS NULL AND file.storage_provider='supabase'
      AND file.bucket='ucat-images' AND file.mimetype LIKE 'image/%' AND NULLIF(file.storage_path,'') IS NOT NULL
    RETURNING receipt.file_id
  )
  INSERT INTO public.ucat_live_authored_image_links(source_kind,source_id,file_id)
  SELECT p_kind,p_source_id,claimed.file_id FROM claimed ON CONFLICT DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_sync_authored_image_links(text,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.tutor_ucat_replace_learning_module_blocks_with_live_images(p_module_id uuid,p_blocks jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item jsonb; selected public.ucat_learning_module_blocks%ROWTYPE; draft uuid; ordinal bigint;
BEGIN
  PERFORM public.tutor_ucat_replace_learning_module_blocks(p_module_id,p_blocks);
  FOR item, ordinal IN SELECT value, ordinality FROM jsonb_array_elements(p_blocks) WITH ORDINALITY LOOP
    IF item->>'live_image_draft_id' IS NULL THEN CONTINUE; END IF;
    BEGIN draft := (item->>'live_image_draft_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Image draft unavailable' USING ERRCODE='22023'; END;
    SELECT * INTO selected FROM public.ucat_learning_module_blocks block
    WHERE block.learning_module_id=p_module_id AND block.deleted_at IS NULL
      AND block.index=COALESCE((item->>'index')::integer,(ordinal-1)::integer);
    IF selected.id IS NULL OR selected.block_type <> 'text' THEN RAISE EXCEPTION 'Image draft unavailable' USING ERRCODE='22023'; END IF;
    PERFORM public.ucat_live_sync_authored_image_links('lesson',selected.id,draft,selected.content->'body');
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.tutor_ucat_replace_learning_module_blocks_with_live_images(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tutor_ucat_replace_learning_module_blocks_with_live_images(uuid,jsonb) TO authenticated;

CREATE FUNCTION public.tutor_ucat_upsert_skill_trainer_item_with_live_images(p_item_id uuid,p_skill_trainer_id uuid,p_content jsonb,p_source_question_stem_id uuid,p_is_active boolean,p_draft_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item_id uuid;
BEGIN
  item_id := public.tutor_ucat_upsert_skill_trainer_item(p_item_id,p_skill_trainer_id,p_content,p_source_question_stem_id,p_is_active);
  PERFORM public.ucat_live_sync_authored_image_links('trainer',item_id,p_draft_id,jsonb_build_array(p_content->'passage',p_content->'question'));
  RETURN item_id;
END;
$$;
REVOKE ALL ON FUNCTION public.tutor_ucat_upsert_skill_trainer_item_with_live_images(uuid,uuid,jsonb,uuid,boolean,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tutor_ucat_upsert_skill_trainer_item_with_live_images(uuid,uuid,jsonb,uuid,boolean,uuid) TO authenticated;

CREATE FUNCTION public.ucat_live_prune_authored_image_links()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE kind text; target_id uuid; document jsonb; file_ids text[];
BEGIN
  kind := CASE TG_TABLE_NAME WHEN 'ucat_learning_module_blocks' THEN 'lesson' ELSE 'trainer' END;
  target_id := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
  IF TG_OP <> 'DELETE' AND NEW.deleted_at IS NULL THEN
    IF kind='lesson' THEN
      IF NEW.block_type='text' THEN document := NEW.content->'body'; END IF;
    ELSE document := jsonb_build_array(NEW.content->'passage',NEW.content->'question'); END IF;
  END IF;
  SELECT COALESCE(array_agg(DISTINCT image->'attrs'->>'fileId') FILTER (WHERE image->'attrs'->>'fileId' IS NOT NULL),ARRAY[]::text[])
  INTO file_ids FROM jsonb_path_query(document,'$.** ? (@.type == "image")') image;
  DELETE FROM public.ucat_live_authored_image_links link WHERE link.source_kind=kind AND link.source_id=target_id AND NOT (link.file_id::text = ANY(file_ids));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_prune_authored_image_links() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ucat_live_prune_lesson_image_links AFTER INSERT OR UPDATE OR DELETE ON public.ucat_learning_module_blocks FOR EACH ROW EXECUTE FUNCTION public.ucat_live_prune_authored_image_links();
CREATE TRIGGER ucat_live_prune_trainer_image_links AFTER INSERT OR UPDATE OR DELETE ON public.ucat_skill_trainer_items FOR EACH ROW EXECUTE FUNCTION public.ucat_live_prune_authored_image_links();

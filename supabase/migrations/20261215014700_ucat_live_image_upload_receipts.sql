CREATE TABLE public.ucat_live_image_upload_receipts (
  file_id uuid PRIMARY KEY REFERENCES public.files(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('lesson', 'trainer')),
  claimed_source_id uuid
);
ALTER TABLE public.ucat_live_image_upload_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_live_image_upload_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_register_live_image_upload(p_staff_id uuid, p_draft_id uuid, p_source_kind text, p_file jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE file_id uuid;
BEGIN
  IF p_staff_id IS NULL OR p_draft_id IS NULL OR COALESCE(p_source_kind,'') NOT IN ('lesson', 'trainer')
    OR jsonb_typeof(p_file) IS DISTINCT FROM 'object' OR COALESCE(p_file->>'mimetype','') NOT LIKE 'image/%'
    OR NULLIF(p_file->>'filename','') IS NULL OR NULLIF(p_file->>'storage_path','') IS NULL
    OR p_file->>'storage_provider' IS DISTINCT FROM 'supabase' OR p_file->>'bucket' IS DISTINCT FROM 'ucat-images'
    OR (p_file->>'created_by') IS DISTINCT FROM p_staff_id::text
  THEN RAISE EXCEPTION 'Image upload unavailable' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.files(filename,mimetype,size_bytes,storage_provider,bucket,storage_path,metadata,created_by)
  VALUES (p_file->>'filename',p_file->>'mimetype',(p_file->>'size_bytes')::bigint,'supabase','ucat-images',p_file->>'storage_path',p_file->'metadata',p_staff_id)
  RETURNING id INTO file_id;
  INSERT INTO public.ucat_live_image_upload_receipts(file_id,uploader_id,draft_id,source_kind)
  VALUES (file_id,p_staff_id,p_draft_id,p_source_kind);
  RETURN file_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_register_live_image_upload(uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_register_live_image_upload(uuid,uuid,text,jsonb) TO service_role;

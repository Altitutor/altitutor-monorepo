-- Session preparation replaces the ordered attachment list. Compare the
-- editor's original row identities under the same lock used by session start.
CREATE FUNCTION public.ucat_live_replace_prepared_attachments(
  p_actor_user_id uuid, p_session_id uuid, p_expected_attachment_ids uuid[], p_attachments jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_attachment_ids uuid[];
BEGIN
  PERFORM public.ucat_live_resource_catalog_access(p_actor_user_id, p_session_id);
  PERFORM 1 FROM public.sessions WHERE id = p_session_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM public.ucat_live_sessions WHERE session_id = p_session_id) THEN
    RAISE EXCEPTION 'Session already started' USING ERRCODE = 'PT409';
  END IF;

  SELECT COALESCE(array_agg(id ORDER BY position), '{}'::uuid[])
  INTO current_attachment_ids
  FROM public.ucat_live_session_attachments WHERE session_id = p_session_id;

  IF current_attachment_ids IS DISTINCT FROM p_expected_attachment_ids THEN
    RAISE EXCEPTION 'Session content has changed' USING ERRCODE = 'PT409';
  END IF;

  PERFORM public.ucat_live_replace_attachments(p_actor_user_id, p_session_id, p_attachments);
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_replace_prepared_attachments(uuid, uuid, uuid[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_replace_prepared_attachments(uuid, uuid, uuid[], jsonb) TO service_role;

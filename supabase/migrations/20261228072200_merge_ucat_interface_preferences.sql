-- Merge inside the row update so concurrent writes cannot overwrite other keys.
CREATE FUNCTION public.merge_ucat_interface_preferences(
  p_auth_user_id uuid,
  p_patch jsonb
) RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  INSERT INTO public.user_interface_preferences AS stored (auth_user_id, app_key, preferences)
  VALUES (p_auth_user_id, 'ucat-web', p_patch)
  ON CONFLICT (auth_user_id, app_key) DO UPDATE
  SET preferences = stored.preferences || EXCLUDED.preferences
  RETURNING stored.preferences;
$$;

REVOKE ALL ON FUNCTION public.merge_ucat_interface_preferences(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_ucat_interface_preferences(uuid, jsonb)
  TO service_role;

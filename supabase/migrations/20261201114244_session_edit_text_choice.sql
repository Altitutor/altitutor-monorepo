-- Scope the choice to a single session's schedule event in this update transaction.
CREATE FUNCTION public.annotate_session_edit_text_choice()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.payload := NEW.payload || '{"send_automated_texts":false}'::jsonb;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.annotate_session_edit_text_choice() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER annotate_session_edit_text_choice
BEFORE INSERT ON public.domain_events
FOR EACH ROW
WHEN (
  NEW.event_name = 'session.schedule_updated'
  AND NEW.subject_type = 'session'
  AND NEW.subject_id::text = current_setting('app.session_edit_without_texts', true)
)
EXECUTE FUNCTION public.annotate_session_edit_text_choice();

CREATE FUNCTION public.edit_session_without_automated_texts(
  p_session_id uuid,
  p_type public.session_type,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_subject_id uuid DEFAULT NULL,
  p_class_id uuid DEFAULT NULL
)
RETURNS public.sessions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  previous_choice text := current_setting('app.session_edit_without_texts', true);
  updated public.sessions;
BEGIN
  IF NOT coalesce((SELECT public.is_adminstaff_active()), false) THEN
    RAISE EXCEPTION 'Admin staff access required' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.session_edit_without_texts', p_session_id::text, true);
  UPDATE public.sessions
  SET type = p_type,
      start_at = p_start_at,
      end_at = p_end_at,
      subject_id = p_subject_id,
      class_id = p_class_id
  WHERE id = p_session_id
  RETURNING * INTO STRICT updated;
  PERFORM set_config('app.session_edit_without_texts', coalesce(previous_choice, ''), true);

  RETURN updated;
END;
$$;

REVOKE ALL ON FUNCTION public.edit_session_without_automated_texts(
  uuid, public.session_type, timestamptz, timestamptz, uuid, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_session_without_automated_texts(
  uuid, public.session_type, timestamptz, timestamptz, uuid, uuid
) TO authenticated;

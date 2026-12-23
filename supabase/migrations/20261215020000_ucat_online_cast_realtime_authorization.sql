CREATE TABLE public.ucat_online_cast_configuration (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE public.ucat_online_cast_configuration ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ucat_online_cast_configuration FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.ucat_online_cast_configuration (singleton, enabled) VALUES (true, false);

CREATE FUNCTION public.ucat_online_cast_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT enabled FROM public.ucat_online_cast_configuration WHERE singleton), false);
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_enabled() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.ucat_online_cast_can_receive(p_session_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid := (SELECT auth.uid()); access jsonb;
BEGIN
  IF NOT public.ucat_online_cast_enabled() THEN RETURN false; END IF;
  IF actor_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.ucat_live_sessions live
    WHERE live.session_id = p_session_id AND live.ended_at IS NULL
  ) THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.staff tutor WHERE tutor.user_id = actor_id
      AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
  ) THEN
    RETURN public.ucat_live_call_mode(actor_id, p_session_id, 'tutor') IS TRUE;
  END IF;
  access := public.current_ucat_portal_access();
  IF access->>'student_id' IS NULL OR access->>'ucat_signup_completed_at' IS NULL
      OR access->>'active_staff_role' IS NOT NULL THEN
    RETURN false;
  END IF;
  RETURN public.ucat_live_call_mode(actor_id, p_session_id, 'student') IS TRUE;
EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE 'PT409' THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_online_cast_can_receive(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ucat_online_cast_can_receive(uuid) TO authenticated, service_role;

CREATE POLICY ucat_online_cast_broadcast_select ON realtime.messages
FOR SELECT TO authenticated USING (
  extension = 'broadcast'
  AND topic = (SELECT realtime.topic())
  AND CASE
    WHEN (SELECT realtime.topic()) ~ '^ucat-online-cast:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    THEN public.ucat_online_cast_can_receive(substring((SELECT realtime.topic()) FROM 18)::uuid)
    ELSE false
  END
);

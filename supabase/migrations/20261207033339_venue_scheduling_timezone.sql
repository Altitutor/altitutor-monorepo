-- Venue scheduling settings and personal calendar display preferences have
-- different owners. Wall-clock rules retain the timezone they were authored in.
CREATE FUNCTION public.is_scheduling_timezone(p_timezone text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_timezone_names
    WHERE name = p_timezone
      AND (name = 'UTC' OR pg_catalog.strpos(name, '/') > 0)
      AND name NOT LIKE 'posix/%'
      AND name NOT LIKE 'right/%'
  );
$$;

REVOKE ALL ON FUNCTION public.is_scheduling_timezone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_scheduling_timezone(text) TO authenticated, service_role;

CREATE TABLE public.scheduling_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  venue_timezone text NOT NULL CHECK (public.is_scheduling_timezone(venue_timezone)),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.scheduling_settings (venue_timezone) VALUES ('Australia/Adelaide');

ALTER TABLE public.scheduling_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduling_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (venue_timezone) ON public.scheduling_settings TO authenticated, service_role;

CREATE POLICY "Admin staff read scheduling settings"
  ON public.scheduling_settings FOR SELECT TO authenticated
  USING ((SELECT public.is_adminstaff_active()));

CREATE POLICY "Admin staff update scheduling settings"
  ON public.scheduling_settings FOR UPDATE TO authenticated
  USING ((SELECT public.is_adminstaff_active()))
  WITH CHECK ((SELECT public.is_adminstaff_active()));

CREATE TRIGGER update_scheduling_settings_updated_at
  BEFORE UPDATE ON public.scheduling_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- Guests need the venue clock for booking. Publish only the named timezone.
CREATE VIEW public.vscheduling_venue_timezone
WITH (security_invoker = false) AS
SELECT venue_timezone
FROM public.scheduling_settings
WHERE singleton;

REVOKE ALL ON public.vscheduling_venue_timezone FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vscheduling_venue_timezone TO anon, authenticated, service_role;

-- A dedicated column lets calendar preferences be updated independently of the
-- existing app-owned JSON, which may be replaced by a concurrent settings save.
ALTER TABLE public.user_interface_preferences
  ADD COLUMN scheduling_timezone text
  CHECK (scheduling_timezone IS NULL OR public.is_scheduling_timezone(scheduling_timezone));

CREATE VIEW public.vstudent_scheduling_timezone_preferences
WITH (security_invoker = false) AS
SELECT app_key, scheduling_timezone
FROM public.user_interface_preferences
WHERE auth_user_id = (SELECT auth.uid())
  AND (SELECT public.is_student())
  AND app_key IN ('student-web', 'ucat-web');

CREATE VIEW public.vtutor_scheduling_timezone_preferences
WITH (security_invoker = false) AS
SELECT scheduling_timezone
FROM public.user_interface_preferences
WHERE auth_user_id = (SELECT auth.uid())
  AND (SELECT public.is_tutor())
  AND app_key = 'tutor-web';

REVOKE ALL ON public.vstudent_scheduling_timezone_preferences,
  public.vtutor_scheduling_timezone_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_scheduling_timezone_preferences,
  public.vtutor_scheduling_timezone_preferences TO authenticated;

-- Phone routing now reads actual staffed Admin Shift Sessions. Retain the old
-- values privately so an operational rollback can recover the configured week.
DROP VIEW admin_reporting.opening_hours;
ALTER TABLE public.opening_hours SET SCHEMA private;
ALTER TABLE private.opening_hours RENAME TO retired_opening_hours;
REVOKE ALL ON private.retired_opening_hours FROM PUBLIC, anon, authenticated, service_role;

-- Render new student schedule notifications in the recipient's portal clock.
-- A guest has no account setting, so booking messages continue to use venue time.
CREATE FUNCTION private.schedule_notification_window(p_start timestamptz, p_end timestamptz, p_timezone text)
RETURNS text LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT pg_catalog.to_char(p_start AT TIME ZONE p_timezone, 'Dy FMDD Mon, FMHH12:MI AM')
    || COALESCE(' to ' || pg_catalog.to_char(p_end AT TIME ZONE p_timezone,
      CASE WHEN (p_end AT TIME ZONE p_timezone)::date = (p_start AT TIME ZONE p_timezone)::date
        THEN 'FMHH12:MI AM' ELSE 'Dy FMDD Mon, FMHH12:MI AM' END), '')
    || ' (' || pg_catalog.replace(p_timezone, '_', ' ') || ')'
$$;

CREATE FUNCTION private.student_schedule_time(p_start timestamptz, p_end timestamptz, p_auth_user_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT private.schedule_notification_window(p_start, p_end, COALESCE(preference.scheduling_timezone, venue.timezone))
    || CASE WHEN preference.scheduling_timezone <> venue.timezone
      THEN ' · Venue ' || private.schedule_notification_window(p_start, p_end, venue.timezone)
      ELSE '' END
  FROM (SELECT public.scheduling_venue_timezone() AS timezone) venue
  LEFT JOIN public.user_interface_preferences preference
    ON preference.auth_user_id = p_auth_user_id AND preference.app_key = 'student-web'
$$;

CREATE OR REPLACE FUNCTION private.student_schedule_time(p_start timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT private.schedule_notification_window(p_start, NULL, public.scheduling_venue_timezone())
$$;

REVOKE EXECUTE ON FUNCTION private.schedule_notification_window(timestamptz, timestamptz, text),
  private.student_schedule_time(timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.notify_student_session_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  session_name text;
  cancelled boolean;
  new_start timestamptz;
BEGIN
  IF (OLD.start_at, OLD.end_at, OLD.status, OLD.calendar_tombstone_until, OLD.deleted_at)
     IS NOT DISTINCT FROM
     (NEW.start_at, NEW.end_at, NEW.status, NEW.calendar_tombstone_until, NEW.deleted_at) THEN
    RETURN NEW;
  END IF;

  cancelled := NEW.status <> 'ACTIVE' OR NEW.deleted_at IS NOT NULL
    OR NEW.calendar_tombstone_until IS NOT NULL OR NEW.start_at IS NULL;
  IF cancelled OR OLD.start_at IS DISTINCT FROM NEW.start_at THEN
    UPDATE public.notifications
    SET resolved_at = now()
    WHERE app_scope = 'student_web' AND notification_type = 'STUDENT_SESSION_REMINDER'
      AND resolved_at IS NULL AND metadata->>'sessionId' = NEW.id::text;
  END IF;

  IF OLD.status <> 'ACTIVE' OR OLD.deleted_at IS NOT NULL OR OLD.calendar_tombstone_until IS NOT NULL
    OR GREATEST(OLD.start_at, NEW.start_at) <= now()
    OR OLD.schedule_revision_id IS DISTINCT FROM NEW.schedule_revision_id THEN
    RETURN NEW;
  END IF;

  session_name := private.student_schedule_label(NEW);
  new_start := CASE WHEN cancelled THEN OLD.start_at ELSE NEW.start_at END;

  INSERT INTO public.notifications
    (student_id, app_scope, notification_type, title, body, action_url, metadata)
  SELECT assignment.student_id, 'student_web', 'STUDENT_SESSION_CHANGED',
    CASE WHEN cancelled THEN 'Session cancelled' ELSE 'Session time changed' END,
    CASE WHEN cancelled THEN session_name || ' was cancelled (' || private.student_schedule_time(new_start, OLD.end_at, student.user_id) || ').'
      ELSE session_name || ' is now scheduled for ' || private.student_schedule_time(new_start, NEW.end_at, student.user_id) || '.' END,
    '/classes', jsonb_build_object('sessionId', NEW.id, 'startAt', new_start, 'endAt', CASE WHEN cancelled THEN OLD.end_at ELSE NEW.end_at END, 'cancelled', cancelled)
  FROM public.sessions_students assignment
  JOIN public.students student ON student.id = assignment.student_id AND student.deleted_at IS NULL
  WHERE assignment.session_id = NEW.id AND NOT assignment.planned_absence
    AND NOT assignment.is_rescheduled AND NOT assignment.is_credited
    AND new_start IS NOT NULL;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.queue_student_session_reminders(p_now timestamptz DEFAULT now())
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH inserted AS (
    INSERT INTO public.notifications
      (student_id, app_scope, notification_type, title, body, action_url, metadata, expires_at, dedupe_key)
    SELECT assignment.student_id, 'student_web', 'STUDENT_SESSION_REMINDER', 'Upcoming session',
      private.student_schedule_label(session) || ' starts ' || private.student_schedule_time(session.start_at, NULL, student.user_id) || '.',
      '/classes', jsonb_build_object('sessionId', session.id, 'startAt', session.start_at, 'endAt', session.end_at),
      session.start_at, concat('student-session-reminder:', assignment.student_id, ':', session.id, ':',
        extract(epoch FROM session.start_at))
    FROM public.sessions session
    JOIN public.sessions_students assignment ON assignment.session_id = session.id
    JOIN public.students student ON student.id = assignment.student_id AND student.deleted_at IS NULL
    LEFT JOIN public.mobile_push_preferences preference ON preference.student_id = assignment.student_id
      AND preference.app_scope = 'student_web' AND preference.category = 'session_reminders'
    WHERE session.status = 'ACTIVE' AND session.deleted_at IS NULL AND session.calendar_tombstone_until IS NULL
      AND session.start_at > p_now AND session.start_at <= p_now + interval '1 day'
      AND NOT assignment.planned_absence AND NOT assignment.is_rescheduled AND NOT assignment.is_credited
      AND session.start_at - make_interval(mins => COALESCE(preference.reminder_minutes, 60))
        BETWEEN p_now - interval '10 minutes' AND p_now
    ON CONFLICT (dedupe_key) DO UPDATE
    SET resolved_at = NULL, title = excluded.title, body = excluded.body, metadata = excluded.metadata
    WHERE notifications.resolved_at IS NOT NULL AND notifications.dismissed_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::integer FROM inserted
$$;

ALTER TABLE public.mobile_push_preferences
  DROP CONSTRAINT mobile_push_preferences_recipient_category_check,
  ADD COLUMN reminder_minutes integer,
  ADD CONSTRAINT mobile_push_preferences_reminder_minutes_check CHECK (
    reminder_minutes IS NULL OR (
      app_scope = 'student_web' AND category = 'session_reminders'
      AND reminder_minutes IN (15, 30, 60, 120, 1440)
    )
  ),
  ADD CONSTRAINT mobile_push_preferences_recipient_category_check CHECK (
    (student_id IS NOT NULL AND staff_id IS NULL AND (
      (app_scope = 'student_web' AND category IN ('sessions', 'session_changes', 'session_reminders', 'classes', 'payments'))
      OR (app_scope = 'ucat_web' AND category IN
        ('payments', 'referrals', 'quota_grants', 'quota_limits', 'new_content'))
    ))
    OR (student_id IS NULL AND staff_id IS NOT NULL
      AND app_scope = 'staff_web' AND category = 'tutor_updates')
  );

-- Keep the existing student schedule opt-out when adding the separate switch.
INSERT INTO public.mobile_push_preferences (student_id, app_scope, category, enabled)
SELECT student_id, app_scope, 'session_changes', false
FROM public.mobile_push_preferences
WHERE app_scope = 'student_web' AND category = 'sessions' AND NOT enabled
ON CONFLICT (student_id, app_scope, category) DO NOTHING;

CREATE OR REPLACE FUNCTION public.mobile_push_category(p_scope text, p_type text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_scope = 'student_web' AND p_type = 'STUDENT_ABSENCE_LOGGED' THEN 'sessions'
    WHEN p_scope = 'student_web' AND p_type = 'STUDENT_SESSION_CHANGED' THEN 'session_changes'
    WHEN p_scope = 'student_web' AND p_type = 'STUDENT_SESSION_REMINDER' THEN 'session_reminders'
    WHEN p_scope = 'student_web' AND p_type = 'STUDENT_CLASS_CHANGED' THEN 'classes'
    WHEN p_scope = 'student_web' AND p_type = 'INVOICE_OVERDUE'
      THEN 'payments'
    WHEN p_scope = 'ucat_web' AND p_type IN (
      'ucat.billing.payment_failed',
      'ucat.billing.payment_action_required',
      'ucat.billing.invoice_finalization_failed',
      'ucat.billing.payment_recovered',
      'ucat.billing.access_ended'
    ) THEN 'payments'
    WHEN p_scope = 'ucat_web' AND p_type IN (
      'ucat.referral.gift_pending',
      'ucat.referral.gift_rejected_reset',
      'ucat.referral.free_rejection_reset',
      'ucat.referral.access_gift_earned',
      'ucat.referral.billing_credit_earned',
      'ucat.referral.free_bill_earned'
    ) THEN 'referrals'
    WHEN p_scope = 'ucat_web' AND p_type = 'ucat.quota_reset.granted'
      THEN 'quota_grants'
    WHEN p_scope = 'ucat_web' AND p_type = 'ucat.quota.limit_reached'
      THEN 'quota_limits'
    WHEN p_scope = 'ucat_web' AND p_type IN (
      'ucat.content.sets_released',
      'ucat.content.mocks_released',
      'ucat.content.learning_released'
    ) THEN 'new_content'
    WHEN p_scope = 'staff_web' THEN 'tutor_updates'
    ELSE NULL
  END
$$;

CREATE FUNCTION private.student_schedule_label(p_session public.sessions)
RETURNS text LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_session.type = 'DRAFTING' THEN 'Drafting' || COALESCE(' for ' || NULLIF(subject.name, ''), '')
    ELSE COALESCE(NULLIF(class.short_name, ''), NULLIF(class.long_name, ''),
      NULLIF(p_session.short_name, ''), NULLIF(p_session.long_name, ''),
      NULLIF(subject.short_name, ''), subject.name, initcap(replace(p_session.type::text, '_', ' ')))
  END
  FROM (SELECT 1) source
  LEFT JOIN public.classes class ON class.id = p_session.class_id
  LEFT JOIN public.subjects subject ON subject.id = COALESCE(p_session.subject_id, class.subject_id)
$$;

CREATE FUNCTION private.student_schedule_time(p_start timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT to_char(p_start AT TIME ZONE 'Australia/Adelaide', 'Dy FMDD Mon, FMHH12:MI AM') || ' Adelaide time'
$$;

CREATE FUNCTION private.student_absence_notification_context(p_event uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT jsonb_build_object('sessionId', link.entity_id, 'startAt', session.start_at)
  FROM public.domain_event_entities link
  LEFT JOIN public.sessions session ON session.id = link.entity_id
  WHERE link.domain_event_id = p_event AND link.entity_type = 'session' AND link.role = 'subject'
  ORDER BY link.entity_id
  LIMIT 1
$$;

CREATE FUNCTION private.attach_student_absence_notification_context()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  NEW.metadata := COALESCE(NEW.metadata, '{}'::jsonb)
    || COALESCE(private.student_absence_notification_context(NEW.domain_event_id), '{}'::jsonb);
  RETURN NEW;
END;
$$;

CREATE TRIGGER attach_student_absence_notification_context
BEFORE INSERT ON public.notifications FOR EACH ROW
WHEN (NEW.app_scope = 'student_web' AND NEW.notification_type = 'STUDENT_ABSENCE_LOGGED' AND NEW.domain_event_id IS NOT NULL)
EXECUTE FUNCTION private.attach_student_absence_notification_context();

UPDATE public.notifications notification
SET metadata = COALESCE(notification.metadata, '{}'::jsonb)
  || private.student_absence_notification_context(notification.domain_event_id)
WHERE notification.app_scope = 'student_web'
  AND notification.notification_type = 'STUDENT_ABSENCE_LOGGED'
  AND private.student_absence_notification_context(notification.domain_event_id) IS NOT NULL
  AND NOT COALESCE(notification.metadata ? 'sessionId', false);

CREATE INDEX student_session_reminder_session_idx
  ON public.notifications ((metadata->>'sessionId'), student_id)
  WHERE app_scope = 'student_web' AND notification_type = 'STUDENT_SESSION_REMINDER' AND resolved_at IS NULL;

CREATE FUNCTION private.notify_student_session_change()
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
    CASE WHEN cancelled THEN session_name || ' was cancelled (' || private.student_schedule_time(new_start) || ').'
      ELSE session_name || ' is now scheduled for ' || private.student_schedule_time(new_start)
        || COALESCE(' to ' || to_char(NEW.end_at AT TIME ZONE 'Australia/Adelaide', 'FMHH12:MI AM'), '') || '.' END,
    '/classes', jsonb_build_object('sessionId', NEW.id, 'startAt', new_start, 'cancelled', cancelled)
  FROM public.sessions_students assignment
  JOIN public.students student ON student.id = assignment.student_id AND student.deleted_at IS NULL
  WHERE assignment.session_id = NEW.id AND NOT assignment.planned_absence
    AND NOT assignment.is_rescheduled AND NOT assignment.is_credited
    AND new_start IS NOT NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notify_student_session_change
AFTER UPDATE OF start_at, end_at, status, calendar_tombstone_until, deleted_at ON public.sessions
FOR EACH ROW EXECUTE FUNCTION private.notify_student_session_change();

CREATE FUNCTION private.invalidate_unassigned_student_reminders()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.session_id = NEW.session_id AND OLD.student_id = NEW.student_id
    AND NOT (NEW.planned_absence OR NEW.is_rescheduled OR NEW.is_credited) THEN
    RETURN NEW;
  END IF;
  UPDATE public.notifications
  SET resolved_at = now()
  WHERE app_scope = 'student_web' AND notification_type = 'STUDENT_SESSION_REMINDER'
    AND resolved_at IS NULL AND metadata->>'sessionId' = OLD.session_id::text AND student_id = OLD.student_id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER invalidate_unassigned_student_reminders
AFTER DELETE OR UPDATE OF planned_absence, is_rescheduled, is_credited, session_id, student_id ON public.sessions_students
FOR EACH ROW EXECUTE FUNCTION private.invalidate_unassigned_student_reminders();

CREATE FUNCTION private.notify_student_class_enrolment_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  class_name text;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.enrolled_at, OLD.unenrolled_at, OLD.class_id, OLD.student_id)
      IS NOT DISTINCT FROM (NEW.enrolled_at, NEW.unenrolled_at, NEW.class_id, NEW.student_id) THEN
    RETURN NEW;
  END IF;
  IF NEW.unenrolled_at <= now() AND (TG_OP = 'INSERT' OR OLD.unenrolled_at IS NOT DISTINCT FROM NEW.unenrolled_at) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(class.short_name, ''), NULLIF(class.long_name, ''), subject.name, 'Class')
    INTO class_name
  FROM public.classes class
  LEFT JOIN public.subjects subject ON subject.id = class.subject_id
  WHERE class.id = NEW.class_id;

  INSERT INTO public.notifications (student_id, app_scope, notification_type, title, body, action_url, metadata)
  SELECT student.id, 'student_web', 'STUDENT_CLASS_CHANGED',
    CASE WHEN TG_OP = 'INSERT' THEN 'New class' ELSE 'Class enrolment changed' END,
    class_name, '/classes', jsonb_build_object('classId', NEW.class_id)
  FROM public.students student WHERE student.id = NEW.student_id AND student.deleted_at IS NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notify_student_class_enrolment_change
AFTER INSERT OR UPDATE OF enrolled_at, unenrolled_at, class_id, student_id ON public.classes_students
FOR EACH ROW EXECUTE FUNCTION private.notify_student_class_enrolment_change();

CREATE FUNCTION private.notify_student_class_schedule_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF (OLD.schedule_rows, OLD.schedule_timezone, OLD.schedule_anchor_date, OLD.schedule_frequency_weeks,
      OLD.session_start_date, OLD.session_end_date, OLD.room, OLD.status)
     IS NOT DISTINCT FROM
     (NEW.schedule_rows, NEW.schedule_timezone, NEW.schedule_anchor_date, NEW.schedule_frequency_weeks,
      NEW.session_start_date, NEW.session_end_date, NEW.room, NEW.status) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (student_id, app_scope, notification_type, title, body, action_url, metadata)
  SELECT DISTINCT enrolment.student_id, 'student_web', 'STUDENT_CLASS_CHANGED',
    'Class schedule changed', COALESCE(NULLIF(NEW.short_name, ''), NULLIF(NEW.long_name, ''), subject.name, 'Class'),
    '/classes', jsonb_build_object('classId', NEW.id)
  FROM public.classes_students enrolment
  JOIN public.students student ON student.id = enrolment.student_id AND student.deleted_at IS NULL
  LEFT JOIN public.subjects subject ON subject.id = NEW.subject_id
  WHERE enrolment.class_id = NEW.id AND (enrolment.unenrolled_at IS NULL OR enrolment.unenrolled_at > now())
    AND NEW.session_end_date >= (now() AT TIME ZONE 'Australia/Adelaide')::date;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notify_student_class_schedule_change
AFTER UPDATE OF schedule_rows, schedule_timezone, schedule_anchor_date, schedule_frequency_weeks,
  session_start_date, session_end_date, room, status ON public.classes
FOR EACH ROW EXECUTE FUNCTION private.notify_student_class_schedule_change();

CREATE FUNCTION private.requeue_reopened_student_reminder()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.mobile_push_deliveries (notification_id, device_id, category)
  SELECT NEW.id, device.id, 'session_reminders'
  FROM public.mobile_push_devices device
  LEFT JOIN public.mobile_push_preferences preference ON preference.student_id = device.student_id
    AND preference.app_scope = device.app_scope AND preference.category = 'session_reminders'
  WHERE device.student_id = NEW.student_id AND device.app_scope = 'student_web'
    AND COALESCE(preference.enabled, true)
  ON CONFLICT (notification_id, device_id) DO UPDATE
  SET status = 'pending', attempts = 0, next_attempt_at = now(),
    lease_expires_at = NULL, last_error = NULL, updated_at = now()
  WHERE mobile_push_deliveries.status = 'skipped';
  RETURN NEW;
END;
$$;

CREATE TRIGGER requeue_reopened_student_reminder
AFTER UPDATE OF resolved_at ON public.notifications
FOR EACH ROW WHEN (
  OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS NULL AND NEW.dismissed_at IS NULL
  AND NEW.app_scope = 'student_web' AND NEW.notification_type = 'STUDENT_SESSION_REMINDER'
)
EXECUTE FUNCTION private.requeue_reopened_student_reminder();

CREATE FUNCTION private.queue_student_session_reminders(p_now timestamptz DEFAULT now())
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH inserted AS (
    INSERT INTO public.notifications
      (student_id, app_scope, notification_type, title, body, action_url, metadata, expires_at, dedupe_key)
    SELECT assignment.student_id, 'student_web', 'STUDENT_SESSION_REMINDER', 'Upcoming session',
      private.student_schedule_label(session) || ' starts ' || private.student_schedule_time(session.start_at) || '.',
      '/classes', jsonb_build_object('sessionId', session.id, 'startAt', session.start_at),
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

REVOKE EXECUTE ON FUNCTION private.student_schedule_label(public.sessions), private.student_schedule_time(timestamptz),
  private.student_absence_notification_context(uuid), private.attach_student_absence_notification_context(),
  private.notify_student_session_change(), private.invalidate_unassigned_student_reminders(),
  private.notify_student_class_enrolment_change(), private.notify_student_class_schedule_change(),
  private.requeue_reopened_student_reminder(), private.queue_student_session_reminders(timestamptz)
FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('student-session-reminders', '* * * * *',
      'SELECT private.queue_student_session_reminders()');
  END IF;
END;
$$;

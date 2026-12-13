BEGIN;

SELECT plan(19);

INSERT INTO public.mobile_push_devices (student_id, app_scope, expo_push_token, platform)
VALUES ('10000000-0000-0000-0000-000000000001', 'student_web', 'ExpoPushToken[schedule-test]', 'ios');

INSERT INTO public.sessions (id, type, status, subject_id, start_at, end_at)
VALUES ('df190000-0000-4000-8000-000000000001', 'DRAFTING', 'ACTIVE', (SELECT id FROM public.subjects ORDER BY id LIMIT 1),
  now() + interval '1 hour', now() + interval '90 minutes');

INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('df190000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000001');

SELECT is(public.mobile_push_category('student_web', 'STUDENT_SESSION_REMINDER'),
  'session_reminders', 'reminders have a distinct push preference');
SELECT is(public.mobile_push_category('student_web', 'STUDENT_SESSION_CHANGED'),
  'session_changes', 'session changes have a distinct push preference');
SELECT is(public.mobile_push_category('student_web', 'STUDENT_CLASS_CHANGED'),
  'classes', 'class updates have their own push preference');

SELECT private.queue_student_session_reminders(now());
SELECT private.queue_student_session_reminders(now());

SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_SESSION_REMINDER'
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  1::bigint, 'the default one-hour reminder is idempotent');
SELECT is((SELECT count(*) FROM public.mobile_push_deliveries delivery
  JOIN public.notifications notification ON notification.id = delivery.notification_id
  WHERE delivery.category = 'session_reminders'
    AND notification.metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  1::bigint, 'a registered student device receives the reminder');

UPDATE public.sessions SET start_at = now() + interval '2 hours', end_at = now() + interval '150 minutes'
WHERE id = 'df190000-0000-4000-8000-000000000001';

SELECT ok((SELECT resolved_at IS NOT NULL FROM public.notifications
  WHERE notification_type = 'STUDENT_SESSION_REMINDER'
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  'a moved session resolves its previous reminder');
SELECT ok((SELECT body LIKE 'Drafting for % is now scheduled for % to % (Australia/Adelaide).'
  FROM public.notifications WHERE notification_type = 'STUDENT_SESSION_CHANGED'
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  'a time change includes the session name and its new time');

INSERT INTO public.mobile_push_preferences (student_id, app_scope, category, enabled, reminder_minutes)
VALUES ('10000000-0000-0000-0000-000000000001', 'student_web', 'session_reminders', false, 120);
SELECT private.queue_student_session_reminders(now());

SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_SESSION_REMINDER' AND resolved_at IS NULL
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  1::bigint, 'the two-hour preference produces a fresh shared inbox reminder');
SELECT is((SELECT count(*) FROM public.mobile_push_deliveries delivery
  JOIN public.notifications notification ON notification.id = delivery.notification_id
  WHERE delivery.category = 'session_reminders' AND notification.resolved_at IS NULL
    AND notification.metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  0::bigint, 'disabling reminder push preserves the shared inbox and skips device delivery');

UPDATE public.sessions_students SET planned_absence = true
WHERE session_id = 'df190000-0000-4000-8000-000000000001';

SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_SESSION_REMINDER' AND resolved_at IS NULL
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  0::bigint, 'recording an absence closes the reminder');

UPDATE public.sessions_students SET planned_absence = false
WHERE session_id = 'df190000-0000-4000-8000-000000000001';
SELECT private.queue_student_session_reminders(now());
SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_SESSION_REMINDER' AND resolved_at IS NULL
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  1::bigint, 'undoing the absence restores the same pending reminder');

UPDATE public.sessions SET start_at = now() + interval '1 hour', end_at = now() + interval '90 minutes'
WHERE id = 'df190000-0000-4000-8000-000000000001';
UPDATE public.mobile_push_preferences SET enabled = true, reminder_minutes = 60
WHERE student_id = '10000000-0000-0000-0000-000000000001' AND app_scope = 'student_web' AND category = 'session_reminders';
UPDATE public.mobile_push_deliveries delivery SET status = 'skipped'
FROM public.notifications notification
WHERE notification.id = delivery.notification_id AND delivery.category = 'session_reminders'
  AND notification.metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001';
SELECT private.queue_student_session_reminders(now());

SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_SESSION_REMINDER' AND resolved_at IS NULL
    AND metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  1::bigint, 'a session moved back to its original time restores exactly one reminder');
SELECT is((SELECT count(*) FROM public.mobile_push_deliveries delivery
  JOIN public.notifications notification ON notification.id = delivery.notification_id
  WHERE delivery.category = 'session_reminders' AND delivery.status = 'pending'
    AND notification.metadata->>'sessionId' = 'df190000-0000-4000-8000-000000000001'),
  1::bigint, 'restoring a skipped reminder queues the original device delivery again');

INSERT INTO public.classes_students (id, class_id, student_id, enrolled_at)
VALUES ('df190000-0000-4000-8000-000000000002', '20000000-0000-0000-0000-000000000003',
  '10000000-0000-0000-0000-000000000001', now());
SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_CLASS_CHANGED' AND title = 'New class'
    AND student_id = '10000000-0000-0000-0000-000000000001'
    AND metadata->>'classId' = '20000000-0000-0000-0000-000000000003'),
  1::bigint, 'new enrolment creates a shared class notification');

UPDATE public.classes_students SET unenrolled_at = now() + interval '1 day'
WHERE id = 'df190000-0000-4000-8000-000000000002';
SELECT is((SELECT count(*) FROM public.notifications
  WHERE notification_type = 'STUDENT_CLASS_CHANGED' AND title = 'Class enrolment changed'
    AND student_id = '10000000-0000-0000-0000-000000000001'
    AND metadata->>'classId' = '20000000-0000-0000-0000-000000000003'),
  1::bigint, 'an enrolment change creates a shared class notification');

UPDATE public.scheduling_settings SET venue_timezone = 'Australia/Brisbane' WHERE singleton;
INSERT INTO public.user_interface_preferences (auth_user_id, app_key, scheduling_timezone)
SELECT user_id, 'student-web', 'America/Los_Angeles' FROM public.students
WHERE id = '10000000-0000-0000-0000-000000000001';

SELECT is(private.student_schedule_time('2026-12-08 15:30:00+00'),
  'Wed 9 Dec, 1:30 AM (Australia/Brisbane)', 'the venue clock is the default for messages');
SELECT is(private.student_schedule_time('2026-12-08 15:30:00+00', '2026-12-08 16:30:00+00',
    (SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001')),
  'Tue 8 Dec, 7:30 AM to 8:30 AM (America/Los Angeles) · Venue Wed 9 Dec, 1:30 AM to 2:30 AM (Australia/Brisbane)',
  'a signed-in recipient sees both dates and clocks');
SELECT is(private.schedule_notification_window('2026-12-08 13:30:00+00', '2026-12-08 14:30:00+00', 'Australia/Brisbane'),
  'Tue 8 Dec, 11:30 PM to Wed 9 Dec, 12:30 AM (Australia/Brisbane)', 'a change that crosses local midnight shows both dates');
SELECT ok(NOT has_function_privilege('authenticated', 'private.student_schedule_time(timestamptz,timestamptz,uuid)', 'EXECUTE'),
  'authenticated callers cannot look up another account clock through the private helper');

SELECT * FROM finish();
ROLLBACK;

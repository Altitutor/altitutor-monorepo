BEGIN;
SELECT plan(12);
UPDATE public.ucat_online_cast_configuration SET enabled = true WHERE singleton;

INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000071', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type,
  start_at + interval '210 days', end_at + interval '210 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000071', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000071', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000071');
INSERT INTO public.ucat_live_session_delivery (session_id, online) VALUES ('a5980000-0000-4000-8000-000000000071', true);
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000071', '00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000071', '10000000-0000-0000-0000-000000000001');
UPDATE public.students SET ucat_signup_completed_at = now() WHERE id = '10000000-0000-0000-0000-000000000001';
INSERT INTO realtime.messages(topic, event, extension) VALUES
  ('ucat-online-cast:a5980000-0000-4000-8000-000000000071', 'ucat-online-cast-authorization-probe', 'broadcast'),
  ('ucat-online-cast:a5980000-0000-4000-8000-000000000071', 'ucat-online-cast-authorization-probe', 'presence');

SET LOCAL ROLE authenticated;
SELECT set_config('realtime.topic', 'ucat-online-cast:a5980000-0000-4000-8000-000000000071', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 1::bigint, 'DEV-598: the present assigned tutor can receive only broadcast hints');
RESET ROLE;
UPDATE public.ucat_online_cast_configuration SET enabled = false WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: disabled configuration denies a new subscription');
RESET ROLE;
DELETE FROM public.ucat_online_cast_configuration WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: missing configuration denies a new subscription');
RESET ROLE;
INSERT INTO public.ucat_online_cast_configuration(singleton, enabled) VALUES (true, true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$INSERT INTO realtime.messages(topic,event,payload,extension,private) VALUES ('ucat-online-cast:a5980000-0000-4000-8000-000000000071','forged','{}','broadcast',true)$$, '42501', NULL, 'DEV-598: a tutor cannot publish client-forged hints');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 1::bigint, 'DEV-598: a signed-up rostered present student can receive the hint');
SELECT throws_ok($$INSERT INTO realtime.messages(topic,event,payload,extension,private) VALUES ('ucat-online-cast:a5980000-0000-4000-8000-000000000071','forged','{}','broadcast',true)$$, '42501', NULL, 'DEV-598: a student cannot publish client-forged hints');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: an unassigned student cannot receive the hint');
SELECT set_config('realtime.topic', 'ucat-online-cast:not-a-uuid', true);
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: malformed cast topics fail closed');
RESET ROLE;
UPDATE public.students SET ucat_signup_completed_at = NULL WHERE id = '10000000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('realtime.topic', 'ucat-online-cast:a5980000-0000-4000-8000-000000000071', true);
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: incomplete signup cannot receive the hint');
RESET ROLE;
UPDATE public.students SET ucat_signup_completed_at = now() WHERE id = '10000000-0000-0000-0000-000000000001';
DELETE FROM public.sessions_students WHERE session_id = 'a5980000-0000-4000-8000-000000000071' AND student_id = '10000000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: removal denies a fresh private subscription');
RESET ROLE;
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000071', '10000000-0000-0000-0000-000000000001');
UPDATE public.ucat_live_student_presence SET last_seen_at = now() - interval '36 seconds' WHERE session_id = 'a5980000-0000-4000-8000-000000000071' AND student_id = '10000000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: stale presence cannot obtain a private subscription');
RESET ROLE;
UPDATE public.ucat_live_student_presence SET last_seen_at = now() WHERE session_id = 'a5980000-0000-4000-8000-000000000071' AND student_id = '10000000-0000-0000-0000-000000000001';
UPDATE public.ucat_live_session_delivery SET online = false WHERE session_id = 'a5980000-0000-4000-8000-000000000071';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM realtime.messages WHERE event = 'ucat-online-cast-authorization-probe'), 0::bigint, 'DEV-598: in-person delivery cannot enter the online cast topic');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

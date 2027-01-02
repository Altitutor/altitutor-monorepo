BEGIN;
SELECT plan(7);

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT'),
  status = 'ACTIVE', calendar_tombstone_until = NULL
WHERE id = '50000000-0000-0000-0000-000000000005';

UPDATE public.students SET account_class = 'internal_test'
WHERE id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003');
UPDATE public.students SET account_class = 'external' WHERE id = '10000000-0000-0000-0000-000000000002';

INSERT INTO public.sessions_students (session_id, student_id)
SELECT '50000000-0000-0000-0000-000000000005', id FROM public.students
WHERE id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000003')
ON CONFLICT (session_id, student_id) DO NOTHING;

SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005');

SELECT is(public.ucat_live_call_status('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor'),
  '{"online":false,"participants":[]}'::jsonb, 'DEV-686: in-person status does not return video participants');

INSERT INTO public.ucat_live_session_delivery (session_id, online)
VALUES ('50000000-0000-0000-0000-000000000005', true);
INSERT INTO public.ucat_live_call_candidates (id, session_id, room_name, expires_at, provider_created_at)
VALUES ('a6860000-0000-4000-8000-000000000010', '50000000-0000-0000-0000-000000000005', 'ucat-a6860000-0000-4000-8000-000000000010', now() + interval '1 hour', now());
INSERT INTO public.ucat_live_call_rooms (session_id, id, room_name, room_url, expires_at)
SELECT session_id, id, room_name, 'https://fixture.daily.co/' || room_name, expires_at
FROM public.ucat_live_call_candidates WHERE id = 'a6860000-0000-4000-8000-000000000010';

INSERT INTO public.ucat_live_call_identities (id, session_id, actor_user_id, person_id, role, room_id)
SELECT CASE id
    WHEN '10000000-0000-0000-0000-000000000001' THEN 'a6860000-0000-4000-8000-000000000011'::uuid
    WHEN '10000000-0000-0000-0000-000000000002' THEN 'a6860000-0000-4000-8000-000000000012'::uuid
    ELSE 'a6860000-0000-4000-8000-000000000013'::uuid END,
  '50000000-0000-0000-0000-000000000005', user_id, id, 'student', 'a6860000-0000-4000-8000-000000000010'
FROM public.students
WHERE id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000003');

SELECT is(jsonb_array_length(public.ucat_live_call_status('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor')->'participants'),
  3, 'DEV-686: assigned tutors can identify enrolled call participants');
SELECT is(public.ucat_live_call_status('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student')->'participants',
  '[{"id":"a6860000-0000-4000-8000-000000000011","name":"Alice Williams"},{"id":"a6860000-0000-4000-8000-000000000012","name":"Bob Taylor"}]'::jsonb,
  'DEV-686: students see themselves and external peers without learning internal peer identities');
SELECT throws_ok($$SELECT public.ucat_live_call_status('10000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000005', 'student')$$,
  '42501', 'Not present in this UCAT session', 'DEV-686: enrolled users without current presence cannot read call identities');

UPDATE public.ucat_live_call_identities SET revoked_at = now() WHERE id = 'a6860000-0000-4000-8000-000000000012';
SELECT is(jsonb_array_length(public.ucat_live_call_status('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student')->'participants'),
  1, 'DEV-686: revoked participants are excluded');
UPDATE public.ucat_live_call_candidates SET cleanup_requested_at = now() WHERE id = 'a6860000-0000-4000-8000-000000000010';
SELECT is(public.ucat_live_call_status('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor'),
  '{"online":true,"participants":[]}'::jsonb, 'DEV-686: retiring rooms do not expose identities');
SELECT ok(NOT has_function_privilege('anon', 'public.ucat_live_call_status(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_call_status(uuid,uuid,text)', 'EXECUTE'),
  'DEV-686: browser roles cannot substitute an actor in the call status RPC');

SELECT * FROM finish();
ROLLBACK;

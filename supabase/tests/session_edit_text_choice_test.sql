BEGIN;
SELECT plan(4);

INSERT INTO public.sessions (id, type, status, start_at, end_at)
VALUES ('53900000-0000-4000-8000-000000000001', 'TRIAL_SESSION', 'ACTIVE',
        '2030-01-01 01:00:00+00', '2030-01-01 02:00:00+00');

SELECT set_config('request.jwt.claims',
  json_build_object('sub', id, 'role', 'authenticated')::text, true)
FROM auth.users WHERE email = 'john.doe@altitutor.test';
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ SELECT public.edit_session_without_automated_texts(
    '53900000-0000-4000-8000-000000000001', 'TRIAL_SESSION',
    '2030-01-01 03:00:00+00', '2030-01-01 04:00:00+00'
  ) $$,
  '42501', 'Admin staff access required', 'Tutor cannot make this edit'
);

RESET ROLE;
SELECT set_config('request.jwt.claims',
  json_build_object('sub', id, 'role', 'authenticated')::text, true)
FROM auth.users WHERE email = 'admin@altitutor.test';
SET LOCAL ROLE authenticated;
SELECT is(
  (public.edit_session_without_automated_texts(
    '53900000-0000-4000-8000-000000000001', 'TRIAL_SESSION',
    '2030-01-01 03:00:00+00', '2030-01-01 04:00:00+00'
  )).start_at,
  '2030-01-01 03:00:00+00'::timestamptz,
  'Admin edit saves the changed schedule'
);
UPDATE public.sessions
SET start_at = '2030-01-01 05:00:00+00', end_at = '2030-01-01 06:00:00+00'
WHERE id = '53900000-0000-4000-8000-000000000001';
RESET ROLE;

SELECT is(
  (SELECT payload->'send_automated_texts' FROM public.domain_events
   WHERE event_name = 'session.schedule_updated'
     AND subject_id = '53900000-0000-4000-8000-000000000001'
     AND (payload->>'start_at')::timestamptz = '2030-01-01 03:00:00+00'),
  'false'::jsonb,
  'Opting out records the choice on the schedule event'
);
SELECT ok(
  EXISTS (SELECT 1 FROM public.domain_events
   WHERE event_name = 'session.schedule_updated'
     AND subject_id = '53900000-0000-4000-8000-000000000001'
     AND (payload->>'start_at')::timestamptz = '2030-01-01 05:00:00+00'
     AND NOT payload ? 'send_automated_texts'),
  'The next ordinary edit retains normal text behavior in the same transaction'
);
SELECT * FROM finish();
ROLLBACK;

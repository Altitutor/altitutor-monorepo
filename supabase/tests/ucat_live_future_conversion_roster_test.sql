BEGIN;
SELECT no_plan();

INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT fixture.id, existing.class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'),
  existing.type, fixture.start_at, fixture.start_at + interval '1 hour', 'ACTIVE'
FROM public.sessions existing
CROSS JOIN (VALUES
  ('a6860000-0000-4000-8000-000000000001'::uuid, now() + interval '2 days'),
  ('a6860000-0000-4000-8000-000000000002'::uuid, now() - interval '2 days')
) fixture(id, start_at)
WHERE existing.id = '50000000-0000-0000-0000-000000000005';

INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('a6860000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('a6860000-0000-4000-8000-000000000002', '10000000-0000-0000-0000-000000000001')
ON CONFLICT (session_id, student_id) DO NOTHING;

INSERT INTO public.ucat_live_legacy_session_archive (session_id)
VALUES ('a6860000-0000-4000-8000-000000000001'), ('a6860000-0000-4000-8000-000000000002');
INSERT INTO public.ucat_sessions_resources (session_id, index, ucat_learning_module_id)
VALUES ('a6860000-0000-4000-8000-000000000001', 0, 'f2000000-0000-4000-8000-000000000001'),
  ('a6860000-0000-4000-8000-000000000002', 0, 'f2000000-0000-4000-8000-000000000001');
INSERT INTO public.ucat_sessions_resources (session_id, index, question_set_id)
VALUES ('a6860000-0000-4000-8000-000000000001', 1, 'f3000000-0000-4000-8000-000000000002');

SELECT ok(public.ucat_live_convert_future_legacy_sessions(now()) >= 1, 'Converts the future session');
SELECT results_eq(
  $$SELECT resource_kind FROM public.ucat_live_session_attachments
    WHERE session_id = 'a6860000-0000-4000-8000-000000000001' ORDER BY position$$,
  $$VALUES ('learning-module'::text), ('set'::text)$$,
  'Moves the resources into the live plan in their original order'
);
SELECT is(public.ucat_live_convert_future_legacy_sessions(now()), 0, 'A retry cannot duplicate prepared resources');
SELECT is((SELECT count(*) FROM public.ucat_sessions_resources
  WHERE session_id = 'a6860000-0000-4000-8000-000000000001'), 2::bigint,
  'Retains legacy rows that historical completion and preference records can reference');
SELECT ok((SELECT converted_at IS NULL FROM public.ucat_live_legacy_session_archive
  WHERE session_id = 'a6860000-0000-4000-8000-000000000002'), 'Preserves the historical session');
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT user_id FROM public.students
  WHERE id = '10000000-0000-0000-0000-000000000001'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_legacy_session_archive
  WHERE session_id = 'a6860000-0000-4000-8000-000000000001'), 0::bigint, 'The converted session is absent from the student archive');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_legacy_session_archive
  WHERE session_id = 'a6860000-0000-4000-8000-000000000002'), 1::bigint, 'The student retains historical access');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_sessions_resources
  WHERE session_id = 'a6860000-0000-4000-8000-000000000001'), 0::bigint, 'The converted resources cannot start through the legacy category');
RESET ROLE;

UPDATE public.students SET ucat_signup_completed_at = now()
WHERE id = '10000000-0000-0000-0000-000000000001';
SELECT public.ucat_live_create_online_session('00000000-0000-0000-0000-000000000010',
  'DEV-686 roster test', now() + interval '3 days', 60) AS created_session \gset
SELECT set_config('test.ucat_roster_session_id', :'created_session', true);
SELECT is((public.ucat_live_standalone_roster('00000000-0000-0000-0000-000000000010',
  :'created_session', 'Alice')->>'editable')::boolean, true, 'The tutor who scheduled the standalone online session can edit its roster');
SELECT ok((public.ucat_live_standalone_roster('00000000-0000-0000-0000-000000000010',
  :'created_session', 'Alice')->'candidates') @> '[{"id":"10000000-0000-0000-0000-000000000001"}]'::jsonb,
  'Name search finds the eligible student');
SELECT is(public.ucat_live_standalone_roster('10000000-0000-0000-0000-000000000001',
  :'created_session', 'Alice'), '{"editable":false,"candidates":[]}'::jsonb,
  'An unassigned caller cannot use the session to search the directory');
SELECT lives_ok($$SELECT public.ucat_live_replace_standalone_roster('00000000-0000-0000-0000-000000000010',
  current_setting('test.ucat_roster_session_id')::uuid, ARRAY[]::uuid[],
  ARRAY['10000000-0000-0000-0000-000000000001']::uuid[])$$, 'Assigned tutor can roster the student');
SELECT is((SELECT count(*) FROM public.sessions_students WHERE session_id = :'created_session'
  AND student_id = '10000000-0000-0000-0000-000000000001'), 1::bigint, 'The assignment is visible to the student room membership path');
SELECT lives_ok($$SELECT public.ucat_live_replace_standalone_roster('00000000-0000-0000-0000-000000000010',
  current_setting('test.ucat_roster_session_id')::uuid, ARRAY[]::uuid[],
  ARRAY['10000000-0000-0000-0000-000000000001']::uuid[])$$, 'A retried save is safe');
SELECT throws_ok($$SELECT public.ucat_live_replace_standalone_roster('00000000-0000-0000-0000-000000000010',
  current_setting('test.ucat_roster_session_id')::uuid, ARRAY[]::uuid[],
  ARRAY['10000000-0000-0000-0000-000000000003']::uuid[])$$, 'PT409', 'Roster has changed', 'A stale save cannot replace a concurrent roster');
SELECT throws_ok($$SELECT public.ucat_live_replace_standalone_roster('00000000-0000-0000-0000-000000000010',
  current_setting('test.ucat_roster_session_id')::uuid,
  ARRAY['10000000-0000-0000-0000-000000000001']::uuid[],
  ARRAY['a6860000-0000-4000-8000-000000009999']::uuid[])$$, '22023', 'A selected student is no longer eligible',
  'An unavailable student cannot be added by ID');
INSERT INTO public.ucat_live_sessions (session_id) VALUES (:'created_session');
SELECT throws_ok($$SELECT public.ucat_live_replace_standalone_roster('00000000-0000-0000-0000-000000000010',
  current_setting('test.ucat_roster_session_id')::uuid,
  ARRAY['10000000-0000-0000-0000-000000000001']::uuid[], ARRAY[]::uuid[])$$, '42501', 'Roster is read-only for this session',
  'Tutor roster editing closes when teaching starts');
INSERT INTO public.sessions_staff (session_id, staff_id, type)
VALUES ('a6860000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR')
ON CONFLICT DO NOTHING;
SELECT throws_ok($$SELECT public.ucat_live_replace_standalone_roster('00000000-0000-0000-0000-000000000010',
  'a6860000-0000-4000-8000-000000000001', ARRAY[]::uuid[], ARRAY[]::uuid[])$$,
  '42501', 'Roster is read-only for this session', 'In-person rosters remain with Admin');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_replace_standalone_roster(uuid,uuid,uuid[],uuid[])', 'EXECUTE'), 'Roster writes only run through the authenticated tutor API');


INSERT INTO public.staff_subjects (staff_id, subject_id)
SELECT '00000000-0000-0000-0000-000000000010', id FROM public.subjects WHERE name = 'UCAT'
ON CONFLICT DO NOTHING;

SELECT ok(public.ucat_live_online_session_candidates('00000000-0000-0000-0000-000000000010', 'Alice')
  @> '[{"id":"10000000-0000-0000-0000-000000000001"}]'::jsonb,
  'An active UCAT tutor can find eligible students before creating a standalone session');
SELECT throws_ok($$SELECT public.ucat_live_online_session_candidates('10000000-0000-0000-0000-000000000001', 'Alice')$$,
  '42501', 'UCAT resource access required', 'An unauthorized actor cannot search the roster directory before creation');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_online_session_candidates(uuid,text)', 'EXECUTE'), 'Setup roster search is service-only');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_create_prepared_online_session(uuid,text,timestamptz,integer,uuid[],jsonb)', 'EXECUTE'),
  'Prepared creation is service-only');

SELECT public.ucat_live_create_prepared_online_session('00000000-0000-0000-0000-000000000010',
  'DEV-686 prepared standalone', now() + interval '4 days', 60,
  ARRAY['10000000-0000-0000-0000-000000000001']::uuid[],
  '[{"resource_kind":"set","resource_id":"f3000000-0000-4000-8000-000000000002"},
    {"resource_kind":"learning-module","resource_id":"f2000000-0000-4000-8000-000000000001"}]'
) AS prepared_session \gset
SELECT is((SELECT count(*) FROM public.sessions_students WHERE session_id = :'prepared_session'
  AND student_id = '10000000-0000-0000-0000-000000000001'), 1::bigint, 'Create saves the roster with the schedule');
SELECT is((SELECT array_agg(resource_kind ORDER BY position) FROM public.ucat_live_session_attachments
  WHERE session_id = :'prepared_session'), ARRAY['set', 'learning-module'], 'Create saves content in the chosen order');

SELECT throws_ok($$SELECT public.ucat_live_create_prepared_online_session('00000000-0000-0000-0000-000000000010',
  'DEV-686 rejected standalone', now() + interval '4 days', 60,
  ARRAY['10000000-0000-0000-0000-000000000001']::uuid[],
  '[{"resource_kind":"set","resource_id":"a6860000-0000-4000-8000-000000009999"}]')$$,
  '22023', 'Invalid session preparation', 'Create rejects a resource that is no longer available');
SELECT is((SELECT count(*) FROM public.sessions WHERE long_name = 'DEV-686 rejected standalone'), 0::bigint,
  'An invalid attachment rolls back the schedule and roster');

SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT plan(9);
INSERT INTO public.students (id, first_name, last_name, status)
VALUES ('f6020000-0000-4000-8000-000000000011', 'Session', 'Undo', 'ACTIVE');
INSERT INTO public.sessions (id, type, start_at, end_at, status)
VALUES ('f6020000-0000-4000-8000-000000000012', 'CHECK_IN', now()+interval '1 day', now()+interval '25 hours', 'ACTIVE');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
CREATE TEMP TABLE session_undo AS
SELECT public.change_student_session_membership('f6020000-0000-4000-8000-000000000012',
  'f6020000-0000-4000-8000-000000000011', true) AS id;
SELECT ok((SELECT id IS NOT NULL FROM session_undo), 'the future assignment has an undo receipt');
SELECT lives_ok($$SELECT public.undo_student_session_membership(id) FROM session_undo$$,
  'adding a student can be undone');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.sessions_students WHERE session_id = 'f6020000-0000-4000-8000-000000000012'),
  'the assignment was removed');

CREATE TEMP TABLE previous_assignment AS
SELECT id FROM public.sessions_students WHERE session_id = 'f6020000-0000-4000-8000-000000000012';
WITH added AS (
  INSERT INTO public.sessions_students (session_id, student_id)
  VALUES ('f6020000-0000-4000-8000-000000000012','f6020000-0000-4000-8000-000000000011') RETURNING id
) INSERT INTO previous_assignment SELECT id FROM added;
CREATE TEMP TABLE removal_undo AS
SELECT public.change_student_session_membership('f6020000-0000-4000-8000-000000000012',
  'f6020000-0000-4000-8000-000000000011', false) AS id;
SELECT ok((SELECT id IS NOT NULL FROM removal_undo), 'the future removal has an undo receipt');
SELECT lives_ok($$SELECT public.undo_student_session_membership(id) FROM removal_undo$$, 'the removal can be undone');
SELECT ok(EXISTS (SELECT 1 FROM public.sessions_students
  WHERE session_id = 'f6020000-0000-4000-8000-000000000012'
    AND student_id = 'f6020000-0000-4000-8000-000000000011'
    AND id <> (SELECT id FROM previous_assignment)),
  'restoring a membership preserves the relation and uses a new audited assignment');
CREATE TEMP TABLE second_removal AS
SELECT public.change_student_session_membership('f6020000-0000-4000-8000-000000000012',
  'f6020000-0000-4000-8000-000000000011', false) AS id;
INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('f6020000-0000-4000-8000-000000000012','f6020000-0000-4000-8000-000000000011');
SELECT throws_ok($$SELECT public.undo_student_session_membership(id) FROM second_removal$$,
  '22023', 'This session change can no longer be undone', 'another write invalidates an older undo receipt');
SELECT throws_ok($$SELECT public.undo_student_session_membership(id) FROM removal_undo$$,
  '22023', 'This session change can no longer be undone', 'the receipt is single use');
RESET ROLE;
INSERT INTO public.automation_rules (name, entity_type, enabled, trigger_kind, event_names)
VALUES ('Session removal test rule', 'sessions', true, 'EVENT', ARRAY['session.student_removed']);
SET LOCAL ROLE authenticated;
SELECT ok(public.change_student_session_membership('f6020000-0000-4000-8000-000000000012',
  'f6020000-0000-4000-8000-000000000011', false) IS NULL, 'a configured automation suppresses undo');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT plan(5);

INSERT INTO public.students (id, first_name, last_name, status)
VALUES ('f6020000-0000-4000-8000-000000000001', 'Subject', 'Undo', 'ACTIVE');
CREATE TEMP TABLE subject_undo_fixture AS SELECT id AS subject_id FROM public.subjects ORDER BY id LIMIT 1;
GRANT SELECT ON subject_undo_fixture TO authenticated;

INSERT INTO public.students_online_access_manual (student_id, subject_id, notes)
SELECT 'f6020000-0000-4000-8000-000000000001', subject_id, 'Pre-existing access'
FROM subject_undo_fixture;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);

CREATE TEMP TABLE subject_change AS
SELECT public.set_student_subject('f6020000-0000-4000-8000-000000000001', subject_id, true) AS id
FROM subject_undo_fixture;

SELECT ok(EXISTS (SELECT 1 FROM public.students_subjects WHERE student_id = 'f6020000-0000-4000-8000-000000000001'),
  'adding a subject creates its membership');
SELECT lives_ok($$SELECT public.undo_student_subject(id) FROM subject_change$$, 'adding a subject can be undone');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.students_subjects WHERE student_id = 'f6020000-0000-4000-8000-000000000001')
  AND EXISTS (SELECT 1 FROM public.students_online_access_manual WHERE student_id = 'f6020000-0000-4000-8000-000000000001' AND notes = 'Pre-existing access'),
  'undoing an addition preserves a prior manual access grant');

CREATE TEMP TABLE removal_change AS
SELECT public.set_student_subject('f6020000-0000-4000-8000-000000000001', subject_id, false) AS id
FROM subject_undo_fixture;
SELECT lives_ok($$SELECT public.undo_student_subject(id) FROM removal_change$$, 'removing a subject can be undone');
SELECT ok(EXISTS (SELECT 1 FROM public.students_online_access_manual WHERE student_id = 'f6020000-0000-4000-8000-000000000001' AND notes = 'Pre-existing access'),
  'undo restores the original access grant metadata');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

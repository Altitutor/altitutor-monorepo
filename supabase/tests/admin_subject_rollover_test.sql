BEGIN;
SELECT plan(15);

SELECT set_config('test.rollover_year', (extract(year FROM now() AT TIME ZONE 'Australia/Adelaide')::int - 1)::text, true);

INSERT INTO public.subjects (id, name, year_level) VALUES
  ('f4900000-0000-4000-8000-000000000001', 'Rollover Foundation', 11),
  ('f4900000-0000-4000-8000-000000000004', 'Rollover Unrelated', 12);
INSERT INTO public.subjects (id, name, year_level, prerequisite_subject_id) VALUES
  ('f4900000-0000-4000-8000-000000000002', 'Rollover Advanced A', 12, 'f4900000-0000-4000-8000-000000000001'),
  ('f4900000-0000-4000-8000-000000000003', 'Rollover Advanced B', 12, 'f4900000-0000-4000-8000-000000000001');

INSERT INTO public.students (id, first_name, last_name, status, year_level) VALUES
  ('f4900000-0000-4000-8000-000000000011', 'Pat', 'Rollover', 'ACTIVE', 11),
  ('f4900000-0000-4000-8000-000000000012', 'Caz', 'Rollover', 'ACTIVE', 11),
  ('f4900000-0000-4000-8000-000000000013', 'Kit', 'Rollover', 'DISCONTINUED', 11);

INSERT INTO public.classes
  (id, subject_id, status, session_start_date, session_end_date, day_of_week, start_time, end_time)
VALUES (
  'f4900000-0000-4000-8000-000000000021', 'f4900000-0000-4000-8000-000000000001', 'ACTIVE',
  make_date(current_setting('test.rollover_year')::int, 2, 1),
  make_date(current_setting('test.rollover_year')::int, 11, 30), 3, '13:00', '14:00'
);

INSERT INTO public.sessions (id, type, class_id, subject_id, start_at, end_at, status)
VALUES ('f4900000-0000-4000-8000-000000000031', 'CLASS', 'f4900000-0000-4000-8000-000000000021',
  'f4900000-0000-4000-8000-000000000001',
  make_date(current_setting('test.rollover_year')::int, 11, 30) + time '13:00',
  make_date(current_setting('test.rollover_year')::int, 11, 30) + time '14:00', 'ACTIVE');

INSERT INTO public.classes_students (id, class_id, student_id, enrolled_at, unenrolled_at) VALUES
  (gen_random_uuid(), 'f4900000-0000-4000-8000-000000000021', 'f4900000-0000-4000-8000-000000000011',
    make_date(current_setting('test.rollover_year')::int, 2, 1), NULL),
  (gen_random_uuid(), 'f4900000-0000-4000-8000-000000000021', 'f4900000-0000-4000-8000-000000000012',
    make_date(current_setting('test.rollover_year')::int, 2, 1), make_date(current_setting('test.rollover_year')::int, 11, 30));

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);

SELECT throws_ok(
  $$UPDATE public.subjects SET prerequisite_subject_id = 'f4900000-0000-4000-8000-000000000002'
    WHERE id = 'f4900000-0000-4000-8000-000000000001'$$,
  '23514', 'A subject prerequisite cannot form a cycle.', 'admins cannot save a cycle'
);

SELECT is((
  SELECT jsonb_array_length(row->'nextSubjects')
  FROM jsonb_array_elements(public.preview_subject_rollover(current_setting('test.rollover_year')::int)) row
  WHERE row->>'studentId' = 'f4900000-0000-4000-8000-000000000011'
), 2, 'preview includes both successors to a prerequisite');

SELECT ok((
  SELECT row->>'sourceSubjectId' IS NULL
  FROM jsonb_array_elements(public.preview_subject_rollover(current_setting('test.rollover_year')::int)) row
  WHERE row->>'studentId' = 'f4900000-0000-4000-8000-000000000012'
), 'preview shows a student whose enrolment ended before the final session without proposing that subject');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.preview_subject_rollover(current_setting('test.rollover_year')::int)) row
  WHERE row->>'studentId' = 'f4900000-0000-4000-8000-000000000013'
), 'discontinued relationships are excluded');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM public.students_subjects WHERE student_id = 'f4900000-0000-4000-8000-000000000011'
  AND subject_id = 'f4900000-0000-4000-8000-000000000003'
), 'preview leaves subject assignments alone');

SELECT set_config('test.rollover_choice',
  '[{"student_id":"f4900000-0000-4000-8000-000000000011","source_subject_id":"f4900000-0000-4000-8000-000000000001","next_subject_id":"f4900000-0000-4000-8000-000000000003","reviewed_subject_ids":["f4900000-0000-4000-8000-000000000002","f4900000-0000-4000-8000-000000000003"]}]',true);

SELECT throws_ok(
  $$SELECT public.apply_subject_rollover(current_setting('test.rollover_year')::int,
      current_setting('test.rollover_choice')::jsonb ||
      '[{"student_id":"f4900000-0000-4000-8000-000000000012","source_subject_id":"f4900000-0000-4000-8000-000000000001","next_subject_id":"f4900000-0000-4000-8000-000000000004"}]'::jsonb)$$,
  '40001', 'The rollover preview is out of date. Refresh it and review your choices again.', 'an invalid row rejects the batch'
);
SELECT ok(NOT EXISTS (
  SELECT 1 FROM public.students_subjects WHERE student_id = 'f4900000-0000-4000-8000-000000000011'
  AND subject_id = 'f4900000-0000-4000-8000-000000000003'
), 'a rejected batch leaves other assignments alone');

SELECT throws_ok(
  $$SELECT public.apply_subject_rollover(current_setting('test.rollover_year')::int,
      jsonb_set(current_setting('test.rollover_choice')::jsonb, '{0,reviewed_subject_ids}',
        '["f4900000-0000-4000-8000-000000000003"]'))$$,
  '40001', 'The rollover preview is out of date. Refresh it and review your choices again.',
  'a suggestion that became ambiguous must be reviewed again'
);

SELECT is(public.apply_subject_rollover(current_setting('test.rollover_year')::int,
  current_setting('test.rollover_choice')::jsonb), 1, 'staff can confirm the selected successor');
SELECT is(public.apply_subject_rollover(current_setting('test.rollover_year')::int,
  current_setting('test.rollover_choice')::jsonb), 0, 'retrying the same rollover is idempotent');
SELECT is((
  SELECT row->>'appliedSubjectId'
  FROM jsonb_array_elements(public.preview_subject_rollover(current_setting('test.rollover_year')::int)) row
  WHERE row->>'studentId' = 'f4900000-0000-4000-8000-000000000011'
), 'f4900000-0000-4000-8000-000000000003', 'future reviews show the applied successor');
SELECT ok(EXISTS (
  SELECT 1 FROM public.students_subjects WHERE student_id = 'f4900000-0000-4000-8000-000000000011'
  AND subject_id = 'f4900000-0000-4000-8000-000000000003'
), 'the chosen successor is assigned to the student');
SELECT is((SELECT status::text FROM public.students WHERE id = 'f4900000-0000-4000-8000-000000000011'),
  'ACTIVE', 'a continuing in-person relationship remains active');

SELECT set_config('request.jwt.claims','{"sub":"f4900000-0000-4000-8000-000000000099","role":"authenticated"}',true);
SELECT throws_ok(
  $$SELECT public.preview_subject_rollover(current_setting('test.rollover_year')::int)$$,
  '42501', 'Only active AdminStaff may preview subject rollover.', 'other authenticated users cannot inspect the roster'
);
SELECT throws_ok(
  $$SELECT public.apply_subject_rollover(current_setting('test.rollover_year')::int,current_setting('test.rollover_choice')::jsonb)$$,
  '42501', 'Only active AdminStaff may apply subject rollover.', 'other authenticated users cannot apply the rollover'
);

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

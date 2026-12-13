BEGIN;
SELECT plan(17);

INSERT INTO public.students (id, first_name, last_name, status) VALUES
  ('f5290000-0000-4000-8000-000000000011', 'Alex', 'Class Closeout', 'ACTIVE'),
  ('f5290000-0000-4000-8000-000000000012', 'Robin', 'Class Closeout', 'ACTIVE');

UPDATE public.students SET active_at = '2026-01-20T00:00:00Z'
WHERE id = 'f5290000-0000-4000-8000-000000000011';

INSERT INTO public.classes
  (id, subject_id, status, session_start_date, session_end_date, day_of_week, start_time, end_time)
VALUES
  ('f5290000-0000-4000-8000-000000000021', (SELECT id FROM public.subjects LIMIT 1), 'ACTIVE',
    current_date - 60, current_date - 4, 3, '13:00', '14:00'),
  ('f5290000-0000-4000-8000-000000000022', (SELECT id FROM public.subjects LIMIT 1), 'ACTIVE',
    current_date - 60, current_date + 5, 3, '13:00', '14:00');

INSERT INTO public.sessions (id, type, class_id, start_at, end_at, status, subject_id)
SELECT 'f5290000-0000-4000-8000-000000000031', 'CLASS', id, now() - interval '5 days',
  now() - interval '5 days' + interval '1 hour', 'ACTIVE', subject_id
FROM public.classes WHERE id = 'f5290000-0000-4000-8000-000000000021';

-- A cancelled occurrence is not an outstanding class commitment.
INSERT INTO public.sessions (id, type, class_id, start_at, end_at, status, subject_id)
SELECT 'f5290000-0000-4000-8000-000000000033', 'CLASS', id, now() + interval '5 days',
  now() + interval '5 days 1 hour', 'INACTIVE', subject_id
FROM public.classes WHERE id = 'f5290000-0000-4000-8000-000000000021';

INSERT INTO public.classes_students (id, class_id, student_id, enrolled_at) VALUES
  (gen_random_uuid(), 'f5290000-0000-4000-8000-000000000021', 'f5290000-0000-4000-8000-000000000011', now() - interval '30 days'),
  (gen_random_uuid(), 'f5290000-0000-4000-8000-000000000021', 'f5290000-0000-4000-8000-000000000012', now() - interval '30 days'),
  (gen_random_uuid(), 'f5290000-0000-4000-8000-000000000022', 'f5290000-0000-4000-8000-000000000012', now() - interval '30 days');

INSERT INTO public.sessions (id, type, subject_id, start_at, end_at, status)
SELECT 'f5290000-0000-4000-8000-000000000032', 'CHECK_IN', id,
  now() + interval '1 day', now() + interval '1 day 1 hour', 'ACTIVE'
FROM public.subjects LIMIT 1;
INSERT INTO public.sessions_students (id, session_id, student_id)
VALUES (gen_random_uuid(), 'f5290000-0000-4000-8000-000000000032', 'f5290000-0000-4000-8000-000000000011');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);

SELECT is(public.discontinue_student('f5290000-0000-4000-8000-000000000011',
  '00000000-0000-0000-0000-000000000001')->>'error', 'Student has future sessions',
  'a future independent session blocks closeout');
SELECT is(public.discontinue_student('f5290000-0000-4000-8000-000000000012',
  '00000000-0000-0000-0000-000000000001')->>'error', 'Unenroll student from ongoing classes first',
  'an ongoing class blocks closeout');
SELECT is((SELECT count(*)::integer FROM public.classes_students
  WHERE class_id = 'f5290000-0000-4000-8000-000000000021' AND unenrolled_at IS NULL), 2,
  'failed discontinuations leave finished enrolments open');

RESET ROLE;
UPDATE public.sessions SET status = 'INACTIVE' WHERE id = 'f5290000-0000-4000-8000-000000000032';
SET LOCAL ROLE authenticated;

CREATE TEMP TABLE closeout_result AS SELECT public.discontinue_student('f5290000-0000-4000-8000-000000000011',
  '00000000-0000-0000-0000-000000000001') AS result;
SELECT is((SELECT result->>'success' FROM closeout_result), 'true',
  'a student with only a finished class can be discontinued');
SELECT is((SELECT status::text FROM public.students WHERE id = 'f5290000-0000-4000-8000-000000000011'),
  'DISCONTINUED', 'closeout uses the existing in-person relationship status');
SELECT ok(EXISTS(SELECT 1 FROM public.classes_students WHERE student_id = 'f5290000-0000-4000-8000-000000000011'
  AND unenrolled_at = now() AND unenrolled_by = '00000000-0000-0000-0000-000000000001'),
  'finished enrolment is closed with staff attribution');
SELECT ok(EXISTS(SELECT 1 FROM public.sessions_students WHERE student_id = 'f5290000-0000-4000-8000-000000000011'
  AND session_id = 'f5290000-0000-4000-8000-000000000031'),
  'the past session assignment is preserved');

SELECT throws_ok(
  $$SELECT public.enroll_student_in_class('f5290000-0000-4000-8000-000000000022',
      'f5290000-0000-4000-8000-000000000011', now(),
      '00000000-0000-0000-0000-000000000001')$$,
  'P0001', 'Student must be active to enrol in a class',
  'the ordinary enrolment operation rejects new commitments for a discontinued relationship'
);

SELECT throws_ok(
  $$SELECT public.create_booking_session('CHECK_IN', 'f5290000-0000-4000-8000-000000000011',
      now() + interval '2 days', now() + interval '2 days 1 hour')$$,
  'P0001', 'Discontinued students cannot book sessions',
  'the ordinary booking operation rejects future sessions for a discontinued relationship'
);

SELECT lives_ok($$SELECT public.undo_student_discontinuation((SELECT (result->>'undo_id')::uuid FROM closeout_result))$$,
  'the same staff member can undo their exact closeout');
SELECT is((SELECT status FROM public.students WHERE id = 'f5290000-0000-4000-8000-000000000011'),
  'ACTIVE', 'undo restores the previous status');
SELECT ok(EXISTS (SELECT 1 FROM public.classes_students WHERE student_id = 'f5290000-0000-4000-8000-000000000011'
  AND unenrolled_at IS NULL AND unenrolled_by IS NULL), 'undo restores the original finished class enrolment');
SELECT is((SELECT active_at FROM public.students WHERE id = 'f5290000-0000-4000-8000-000000000011'),
  '2026-01-20T00:00:00Z'::timestamptz, 'undo preserves the original activation timestamp');
SELECT ok((SELECT discontinued_at IS NULL AND discontinued_by IS NULL FROM public.students
  WHERE id = 'f5290000-0000-4000-8000-000000000011'), 'undo removes the accidental discontinuation from reporting');
CREATE TEMP TABLE scheduled_enrolment AS
SELECT public.enroll_student_in_class(
  'f5290000-0000-4000-8000-000000000022',
  'f5290000-0000-4000-8000-000000000011',
  now() + interval '2 days',
  '00000000-0000-0000-0000-000000000001'
) AS id;
SELECT lives_ok($$SELECT public.undo_new_scheduled_class_enrolment(id) FROM scheduled_enrolment$$,
  'the staff member can undo the exact scheduled enrolment before the first lesson');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.classes_students WHERE id = (SELECT id FROM scheduled_enrolment)),
  'undo removes the scheduled enrolment');
RESET ROLE;
SELECT ok(NOT EXISTS (SELECT 1 FROM public.domain_events
  WHERE event_name = 'student.reactivated' AND subject_id = 'f5290000-0000-4000-8000-000000000011'),
  'undo does not fire real reactivation automations');
SELECT * FROM finish();
ROLLBACK;

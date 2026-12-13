BEGIN;
SELECT plan(18);
INSERT INTO public.students (id, first_name, last_name, status)
VALUES ('f6020000-0000-4000-8000-000000000021', 'Class', 'Undo', 'ACTIVE');
INSERT INTO public.classes (id, subject_id, status, session_start_date, session_end_date, day_of_week, start_time, end_time)
VALUES ('f6020000-0000-4000-8000-000000000022', (SELECT id FROM public.subjects LIMIT 1), 'ACTIVE',
  current_date - 5, current_date + 60, 3, '13:00', '14:00');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);

CREATE TEMP TABLE enrolment AS SELECT public.enroll_student_in_class('f6020000-0000-4000-8000-000000000022',
  'f6020000-0000-4000-8000-000000000021', now()-interval '1 day','00000000-0000-0000-0000-000000000001') id;
SELECT ok(public.can_undo_new_class_enrolment((SELECT id FROM enrolment)), 'a new enrolment before the first lesson can be undone');
SELECT lives_ok($$SELECT public.undo_new_scheduled_class_enrolment(id) FROM enrolment$$, 'a past enrolment date alone does not prevent undo');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.classes_students WHERE id=(SELECT id FROM enrolment)), 'undo removes the new enrolment');

CREATE TEMP TABLE second_enrolment AS SELECT public.enroll_student_in_class('f6020000-0000-4000-8000-000000000022',
  'f6020000-0000-4000-8000-000000000021', now()-interval '1 day','00000000-0000-0000-0000-000000000001') id;
INSERT INTO public.sessions (id, class_id, type, start_at, end_at, status)
SELECT 'f6020000-0000-4000-8000-000000000023', 'f6020000-0000-4000-8000-000000000022', 'CLASS',
  now()+interval '2 days', now()+interval '49 hours', 'ACTIVE';
INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('f6020000-0000-4000-8000-000000000023','f6020000-0000-4000-8000-000000000021')
ON CONFLICT (session_id, student_id) DO NOTHING;
CREATE TEMP TABLE previous_assignment AS SELECT id FROM public.sessions_students WHERE session_id='f6020000-0000-4000-8000-000000000023';
CREATE TEMP TABLE undo_end AS
SELECT (public.end_student_class_enrolment_with_undo('f6020000-0000-4000-8000-000000000021',
  'f6020000-0000-4000-8000-000000000022', now()+interval '1 day')->>'undo_id')::uuid id;
SELECT ok((SELECT id IS NOT NULL FROM undo_end), 'plain future assignments permit undo');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.sessions_students WHERE id=(SELECT id FROM previous_assignment)), 'ending enrolment removed the future assignment');
SELECT lives_ok($$SELECT public.undo_class_enrolment_end(id) FROM undo_end$$, 'the same staff member can undo a safe unenrolment');
SELECT ok(EXISTS(SELECT 1 FROM public.classes_students WHERE id=(SELECT id FROM second_enrolment) AND unenrolled_at IS NULL), 'the earlier enrolment window returns');
SELECT ok(EXISTS(SELECT 1 FROM public.sessions_students WHERE id=(SELECT id FROM previous_assignment)), 'the original assignment identity returns');
SELECT throws_ok($$SELECT public.undo_class_enrolment_end(id) FROM undo_end$$, '22023', 'This unenrolment can no longer be undone', 'the receipt is single use');
UPDATE public.classes_students SET unenrolled_at = now()+interval '1 day' WHERE id=(SELECT id FROM second_enrolment);
SELECT ok(public.end_student_class_enrolment_with_undo('f6020000-0000-4000-8000-000000000021',
  'f6020000-0000-4000-8000-000000000022', now()+interval '3 days')->>'undo_id' IS NULL,
  'extending a scheduled end skips the receipt for removing lessons');
UPDATE public.classes_students SET unenrolled_at = NULL WHERE id=(SELECT id FROM second_enrolment);
INSERT INTO public.students (id, first_name, last_name, status)
VALUES ('f6020000-0000-4000-8000-000000000025', 'Scheduled', 'Cancel', 'ACTIVE');
CREATE TEMP TABLE scheduled AS SELECT public.enroll_student_in_class('f6020000-0000-4000-8000-000000000022',
  'f6020000-0000-4000-8000-000000000025', now()+interval '1 day','00000000-0000-0000-0000-000000000001') id;
CREATE TEMP TABLE scheduled_assignment AS SELECT id FROM public.sessions_students
WHERE session_id='f6020000-0000-4000-8000-000000000023' AND student_id='f6020000-0000-4000-8000-000000000025';
CREATE TEMP TABLE cancelled AS SELECT public.cancel_scheduled_class_enrolment_with_undo('f6020000-0000-4000-8000-000000000025',
  'f6020000-0000-4000-8000-000000000022') id;
SELECT ok((SELECT id IS NOT NULL FROM cancelled), 'a clean scheduled cancellation permits Undo');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.classes_students WHERE id=(SELECT id FROM scheduled)), 'cancellation deletes the enrolment');
SELECT lives_ok($$SELECT public.undo_class_enrolment_end(id) FROM cancelled$$, 'Undo can restore the cancelled enrolment');
SELECT ok(EXISTS (SELECT 1 FROM public.classes_students WHERE id=(SELECT id FROM scheduled)), 'the original enrolment identity returns');
SELECT ok(EXISTS (SELECT 1 FROM public.sessions_students WHERE id=(SELECT id FROM scheduled_assignment)), 'the original scheduled assignment identity returns');
CREATE TEMP TABLE stale_schedule AS
SELECT (public.end_student_class_enrolment_with_undo('f6020000-0000-4000-8000-000000000021',
  'f6020000-0000-4000-8000-000000000022', now()+interval '1 day')->>'undo_id')::uuid id;
UPDATE public.sessions SET end_at=end_at+interval '15 minutes' WHERE id='f6020000-0000-4000-8000-000000000023';
SELECT throws_ok($$SELECT public.undo_class_enrolment_end(id) FROM stale_schedule$$,
  '22023','The enrolment or class changed after this action','Undo refuses a lesson duration changed since the unenrolment');
UPDATE public.classes_students SET unenrolled_at = NULL WHERE id=(SELECT id FROM second_enrolment);
INSERT INTO public.invoices (id, student_id, stripe_invoice_id, invoice_date, amount_due_cents, amount_paid_cents, status)
VALUES ('f6020000-0000-4000-8000-000000000024','f6020000-0000-4000-8000-000000000021',
  'in_undo_class_guard', current_date, 6000, 6000, 'paid');
INSERT INTO public.invoice_items (invoice_id, sessions_students_id, stripe_invoice_item_id, amount_cents, description, session_id, student_id, line_kind)
SELECT 'f6020000-0000-4000-8000-000000000024', id, 'ii_undo_class_guard', 6000, 'Paid class lesson', session_id, student_id, 'session_charge'
FROM public.sessions_students WHERE session_id='f6020000-0000-4000-8000-000000000023'
  AND student_id='f6020000-0000-4000-8000-000000000021';
SELECT is(public.can_undo_new_class_enrolment((SELECT id FROM second_enrolment)), false, 'an invoice prevents showing Undo for enrolment');
SELECT ok(public.end_student_class_enrolment_with_undo('f6020000-0000-4000-8000-000000000021',
  'f6020000-0000-4000-8000-000000000022', now()+interval '1 day')->>'undo_id' IS NULL, 'billing adjustments prevent showing Undo for unenrolment');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

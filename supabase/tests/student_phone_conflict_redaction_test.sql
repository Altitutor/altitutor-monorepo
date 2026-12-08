BEGIN;
SELECT plan(8);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO public.students (id, first_name, last_name, phone) VALUES
  ('58000000-0000-4000-8000-000000000001', 'Fixture', 'Student', '+61491570158'),
  ('58000000-0000-4000-8000-000000000002', 'Fixture', 'Applicant', '+61491570159');
INSERT INTO public.parents (id, first_name, last_name, phone)
VALUES ('58000000-0000-4000-8000-000000000003', 'Fixture', 'Parent', '+61491570160');
INSERT INTO public.staff (id, first_name, last_name, role, status, phone_number)
VALUES ('58000000-0000-4000-8000-000000000004', 'Fixture', 'Staff', 'ADMINSTAFF', 'ACTIVE', '+61491570161');

SELECT throws_ok(
  $$INSERT INTO public.students (id, first_name, last_name, phone)
    VALUES ('58000000-0000-4000-8000-000000000005', 'Fixture', 'Duplicate', '+61491570158')$$,
  'P0001', 'Phone number [redacted] is already associated with another student (ID: [redacted])',
  'signup insert reports a student phone conflict without identifiers');
SELECT throws_ok(
  $$UPDATE public.students SET phone = '+61491570160' WHERE id = '58000000-0000-4000-8000-000000000002'$$,
  'P0001', 'Phone number [redacted] is already associated with a parent (ID: [redacted])',
  'signup update reports a parent phone conflict without identifiers');
SELECT throws_ok(
  $$UPDATE public.students SET phone = '+61491570161' WHERE id = '58000000-0000-4000-8000-000000000002'$$,
  'P0001', 'Phone number [redacted] is already associated with a staff member (ID: [redacted])',
  'signup update reports a staff phone conflict without identifiers');

SELECT is(
  (SELECT student_id FROM public.contacts WHERE phone_e164 = '+61491570158'),
  '58000000-0000-4000-8000-000000000001'::uuid,
  'failed insert leaves the original student contact owned');
SELECT is(
  (SELECT student_id FROM public.contacts WHERE phone_e164 = '+61491570159'),
  '58000000-0000-4000-8000-000000000002'::uuid,
  'failed updates roll back detachment of the applicant contact');
SELECT is(
  (SELECT phone FROM public.students WHERE id = '58000000-0000-4000-8000-000000000002'),
  '+61491570159',
  'failed updates preserve the applicant profile phone');
SELECT lives_ok(
  $$UPDATE public.students SET phone = '+61491570162' WHERE id = '58000000-0000-4000-8000-000000000002'$$,
  'changing to an unowned phone still succeeds');
SELECT is(
  (SELECT student_id FROM public.contacts WHERE phone_e164 = '+61491570162'),
  '58000000-0000-4000-8000-000000000002'::uuid,
  'a valid change still links the new phone contact');

SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT no_plan();
UPDATE public.booking_settings SET setting_value = '0' WHERE setting_key = 'shift_edge_buffer_minutes';

-- Exercise the public booking RPC with real phone/contact triggers and staff
-- assignment. Every fixture and booking is rolled back at the end of the test.
INSERT INTO auth.users(id) VALUES ('bc210000-0000-4000-8000-000000000001');
INSERT INTO public.staff(
  id, user_id, first_name, last_name, role, status,
  availability_monday, availability_tuesday, availability_wednesday,
  availability_thursday, availability_friday, availability_saturday_am,
  availability_saturday_pm, availability_sunday_am, availability_sunday_pm
) VALUES (
  'bc210000-0000-4000-8000-000000000002',
  'bc210000-0000-4000-8000-000000000001', 'Booking', 'Tutor', 'TUTOR', 'ACTIVE',
  true, true, true, true, true, true, true, true, true
);
DELETE FROM public.opening_hours;
INSERT INTO public.opening_hours(day_of_week, start_time, end_time, is_active)
SELECT day, '09:00'::time, '17:00'::time, true FROM generate_series(0, 6) day;

-- Trial/subsidy capacity now comes from staffed admin shifts rather than
-- weekly availability or session capability flags.
CREATE TEMP TABLE phone_test_shifts AS
WITH inserted AS (
  INSERT INTO public.sessions(id, type, start_at, end_at, status)
  SELECT gen_random_uuid(), 'ADMIN_SHIFT',
    ((current_date + day)::text || ' 09:00')::timestamp AT TIME ZONE 'Australia/Adelaide',
    ((current_date + day)::text || ' 17:00')::timestamp AT TIME ZONE 'Australia/Adelaide',
    'ACTIVE'
  FROM generate_series(200, 240) day
  RETURNING id
)
SELECT id FROM inserted;
INSERT INTO public.sessions_staff(session_id, staff_id, type)
SELECT id, 'bc210000-0000-4000-8000-000000000002', 'MAIN_TUTOR' FROM phone_test_shifts;

CREATE TEMP TABLE bookings(name text PRIMARY KEY, result jsonb);
SELECT lives_ok($booking$
  INSERT INTO bookings VALUES ('same-family-number', public.create_public_trial_booking(
    p_student_first_name := 'Shared', p_student_last_name := 'Phone',
    p_student_email := 'shared-family-phone@example.test',
    p_student_phone := '0412 345 601', p_curriculum := 'SACE',
    p_start_at := ((current_date + 200)::text || ' 10:00')::timestamp AT TIME ZONE 'Australia/Adelaide',
    p_end_at := ((current_date + 200)::text || ' 10:30')::timestamp AT TIME ZONE 'Australia/Adelaide',
    p_parent_first_name := 'Shared', p_parent_last_name := 'Parent',
    p_parent_email := 'shared-family-parent@example.test', p_parent_phone := '+61412345601'
  ));
$booking$, 'a family can book with the same phone in the student and parent fields');

SELECT is(
  (SELECT phone FROM public.students WHERE id = (SELECT (result->>'student_id')::uuid FROM bookings WHERE name = 'same-family-number')),
  NULL::text, 'the conflicting phone is omitted from the student profile'
);
SELECT is(
  (SELECT phone FROM public.parents WHERE email = 'shared-family-parent@example.test'),
  '+61412345601', 'the parent retains the shared phone'
);
SELECT ok(EXISTS (
  SELECT 1 FROM public.notes
  WHERE target_type = 'students'
    AND target_id = (SELECT (result->>'student_id')::uuid FROM bookings WHERE name = 'same-family-number')
    AND is_alert
    AND public.extract_text_from_prosemirror_json(note) LIKE '%Student phone%0412 345 601%'
), 'the submitted student phone is preserved in a student account alert note');

SELECT ok(EXISTS (
  SELECT 1 FROM public.sessions_parents sp
  JOIN public.parents p ON p.id = sp.parent_id
  JOIN public.parents_students ps ON ps.parent_id = p.id
  WHERE sp.session_id = (SELECT (result->>'session_id')::uuid FROM bookings WHERE name = 'same-family-number')
    AND ps.student_id = (SELECT (result->>'student_id')::uuid FROM bookings WHERE name = 'same-family-number')
    AND p.email = 'shared-family-parent@example.test'
), 'shared-phone booking retains parent links for the student and session');

INSERT INTO public.students(id, first_name, last_name, email, phone, status)
VALUES ('bc210000-0000-4000-8000-000000000003', 'Existing', 'Student', 'phone-owner@example.test', '+61412345602', 'ACTIVE');
INSERT INTO public.parents(id, first_name, last_name, email, phone)
VALUES ('bc210000-0000-4000-8000-000000000004', 'Existing', 'Parent', 'phone-owner-parent@example.test', '+61412345603');
UPDATE public.staff SET phone_number = '+61412345604'
WHERE id = 'bc210000-0000-4000-8000-000000000002';
CREATE TEMP TABLE original_contacts AS
SELECT * FROM public.contacts WHERE phone_e164 IN ('+61412345602', '+61412345603', '+61412345604');

CREATE FUNCTION pg_temp.book_trial(
  case_name text, student_phone text, parent_phone text DEFAULT NULL,
  parent_email text DEFAULT NULL, session_type text DEFAULT 'TRIAL_SESSION'
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  booking_day date := current_date + 201 + (SELECT count(*)::integer FROM bookings);
BEGIN
  INSERT INTO bookings VALUES (case_name, public.create_public_trial_booking(
    p_student_first_name := 'Booking', p_student_last_name := case_name,
    p_student_email := case_name || '@example.test',
    p_student_phone := student_phone, p_curriculum := 'SACE',
    p_start_at := (booking_day::text || ' 10:00')::timestamp AT TIME ZONE 'Australia/Adelaide',
    p_end_at := (booking_day::text || ' 10:30')::timestamp AT TIME ZONE 'Australia/Adelaide',
    p_parent_first_name := 'Booking', p_parent_last_name := 'Parent',
    p_parent_email := parent_email, p_parent_phone := parent_phone,
    p_session_type := session_type
  ));
END;
$$;

CREATE TEMP TABLE conflict_cases(name text, role text, phone text);
INSERT INTO conflict_cases VALUES
  ('student-existing-student', 'Student', '+61412345602'),
  ('student-existing-parent', 'Student', '+61412345603'),
  ('student-existing-staff', 'Student', '+61412345604'),
  ('parent-existing-student', 'Parent', '+61412345602'),
  ('parent-existing-parent', 'Parent', '+61412345603'),
  ('parent-existing-staff', 'Parent', '+61412345604');

SELECT lives_ok(format('SELECT pg_temp.book_trial(%L, %L, %L, %L)',
  name, CASE WHEN role = 'Student' THEN phone END,
  CASE WHEN role = 'Parent' THEN phone END,
  CASE WHEN role = 'Parent' THEN 'parent-' || name || '@example.test' END
), name || ' can book despite an already-owned phone') FROM conflict_cases;

SELECT is((SELECT count(*) FROM conflict_cases c JOIN bookings b ON b.name = c.name
  JOIN public.students s ON s.id = (b.result->>'student_id')::uuid
  WHERE s.phone IS NULL), 6::bigint, 'all conflicting cases have no fabricated student phone');
SELECT is((SELECT count(*) FROM public.parents
  WHERE email IN (SELECT 'parent-' || name || '@example.test' FROM conflict_cases WHERE role = 'Parent')
    AND phone IS NULL), 3::bigint, 'conflicting parent phones are omitted from new parent profiles');
SELECT is((SELECT count(*) FROM conflict_cases c JOIN bookings b ON b.name = c.name
  JOIN public.notes n ON n.target_type = 'students' AND n.target_id = (b.result->>'student_id')::uuid
  WHERE n.is_alert AND n.created_by IS NULL
    AND public.extract_text_from_prosemirror_json(n.note) LIKE '%' || c.role || ' phone%' || c.phone || '%'
), 6::bigint, 'every omitted phone has a system-generated student alert with its submitted role and number');
SELECT is((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.contacts c
  WHERE phone_e164 IN ('+61412345602', '+61412345603', '+61412345604')),
  (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM original_contacts c),
  'existing student, parent and staff contacts are unchanged');

SELECT lives_ok($$SELECT pg_temp.book_trial('both-conflict', '+61412345602', '0412 345 602', 'both-conflict-parent@example.test')$$,
  'both submitted roles may share a number already owned by someone else');
SELECT is((SELECT count(*) FROM public.notes n JOIN bookings b ON n.target_id = (b.result->>'student_id')::uuid
  WHERE b.name = 'both-conflict' AND n.target_type = 'students' AND n.is_alert
    AND public.extract_text_from_prosemirror_json(n.note) LIKE '%Parent phone%0412 345 602%'
    AND public.extract_text_from_prosemirror_json(n.note) LIKE '%Student phone%+61412345602%'),
  1::bigint, 'one student alert retains both submitted numbers and roles');

SELECT lives_ok($$SELECT pg_temp.book_trial('existing-parent', NULL, '+61412345604', 'shared-family-parent@example.test')$$,
  'an existing parent may submit a different shared phone without blocking booking');
SELECT is((SELECT phone FROM public.parents WHERE email = 'shared-family-parent@example.test' AND phone IS NOT NULL),
  '+61412345601', 'existing parent contact details are never overwritten');
SELECT ok(EXISTS (SELECT 1 FROM public.notes n JOIN bookings b ON n.target_id = (b.result->>'student_id')::uuid
  WHERE b.name = 'existing-parent' AND n.target_type = 'students' AND n.is_alert
    AND public.extract_text_from_prosemirror_json(n.note) LIKE '%Parent phone%+61412345604%'),
  'a different submitted phone for a reused parent is also retained in a student alert');

SELECT lives_ok($$SELECT pg_temp.book_trial('normal-phones', '+61412345605', '+61412345606', 'normal-parent@example.test')$$,
  'unused student and parent numbers book normally');
SELECT is((SELECT phone FROM public.students WHERE email = 'normal-phones@example.test'),
  '+61412345605', 'a unique student phone is retained');
SELECT is((SELECT phone FROM public.parents WHERE email = 'normal-parent@example.test'),
  '+61412345606', 'a unique parent phone is retained');
SELECT is((SELECT count(*) FROM public.notes n JOIN bookings b ON n.target_id = (b.result->>'student_id')::uuid
  WHERE b.name = 'normal-phones'), 0::bigint, 'normal bookings do not get a phone alert');

INSERT INTO public.contacts(phone_e164, contact_type) VALUES ('+61412345607', 'LEAD');
SELECT lives_ok($$SELECT pg_temp.book_trial('unowned-lead', '+61412345607')$$,
  'an unowned messaging contact can still become the new student contact');
SELECT is((SELECT student_id FROM public.contacts WHERE phone_e164 = '+61412345607'),
  (SELECT (result->>'student_id')::uuid FROM bookings WHERE name = 'unowned-lead'),
  'the unowned contact is linked to the correct student');

SELECT lives_ok($$SELECT pg_temp.book_trial('no-phones', NULL)$$, 'optional phone omission still works');
SELECT lives_ok($$SELECT pg_temp.book_trial('subsidy-shared', '+61412345602', NULL, NULL, 'SUBSIDY_INTERVIEW')$$,
  'the same public RPC also accepts shared phones for subsidy interviews');
SELECT ok(EXISTS (SELECT 1 FROM public.notes n JOIN bookings b ON n.target_id = (b.result->>'student_id')::uuid
  WHERE b.name = 'subsidy-shared' AND n.is_alert), 'subsidy interview conflicts also produce an alert');

SELECT throws_ok($$SELECT pg_temp.book_trial('invalid-student-phone', 'not-a-phone')$$,
  'P0001', NULL, 'invalid student phone formats are still rejected');
SELECT throws_ok($$SELECT pg_temp.book_trial('invalid-parent-phone', NULL, 'invalid', 'invalid-parent@example.test')$$,
  'P0001', NULL, 'invalid new parent phone formats are still rejected');
SELECT lives_ok($$SELECT public.create_public_trial_booking(
  'Existing', 'Student', 'phone-owner@example.test', '+61412345602', 'SACE',
  ((current_date+239)::text || ' 10:00')::timestamp AT TIME ZONE 'Australia/Adelaide',
  ((current_date+239)::text || ' 10:30')::timestamp AT TIME ZONE 'Australia/Adelaide'
)$$, 'a duplicate student email can book as separate intake without claiming identity');
SELECT is((SELECT count(*) FROM public.students WHERE email='phone-owner@example.test'),2::bigint,
  'duplicate email intake does not silently reuse the original Student');

SELECT throws_ok($$SELECT public.create_public_trial_booking(
  p_student_first_name := 'Unavailable', p_student_last_name := 'Slot',
  p_student_email := 'failed-slot@example.test', p_student_phone := '+61412345602', p_curriculum := 'SACE',
  p_start_at := ((current_date + 250)::text || ' 02:00')::timestamp AT TIME ZONE 'Australia/Adelaide',
  p_end_at := ((current_date + 250)::text || ' 02:30')::timestamp AT TIME ZONE 'Australia/Adelaide',
  p_parent_first_name := 'Unavailable', p_parent_last_name := 'Parent',
  p_parent_email := 'failed-slot-parent@example.test', p_parent_phone := '+61412345609'
)$$, 'P0001', 'No staff available for this slot', 'unavailable slots still fail instead of creating a partial booking');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.students WHERE email = 'failed-slot@example.test')
  AND NOT EXISTS (SELECT 1 FROM public.parents WHERE email = 'failed-slot-parent@example.test')
  AND NOT EXISTS (SELECT 1 FROM public.contacts WHERE phone_e164 = '+61412345609'),
  'failed bookings roll back profiles and reserved phone contacts');

SELECT ok(NOT has_function_privilege('anon',
  'public.create_public_trial_booking(text,text,text,text,text,timestamptz,timestamptz,text,integer,uuid[],text,text,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated',
  'public.create_public_trial_booking(text,text,text,text,text,timestamptz,timestamptz,text,integer,uuid[],text,text,text,text)', 'EXECUTE')
  AND has_function_privilege('service_role',
  'public.create_public_trial_booking(text,text,text,text,text,timestamptz,timestamptz,text,integer,uuid[],text,text,text,text)', 'EXECUTE'),
  'the booking RPC remains service-only behind the public HTTP endpoint');

SELECT * FROM finish();
ROLLBACK;

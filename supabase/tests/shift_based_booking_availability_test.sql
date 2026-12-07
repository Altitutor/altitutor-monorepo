BEGIN;
SELECT no_plan();
SELECT ok(to_regclass('public.opening_hours') IS NULL
  AND to_regclass('admin_reporting.opening_hours') IS NULL,
  'opening hours is retired from the operational and reporting schemas');
SELECT ok(NOT has_table_privilege('authenticated', 'private.retired_opening_hours', 'SELECT')
  AND NOT has_table_privilege('service_role', 'private.retired_opening_hours', 'SELECT'),
  'the legacy rows are only available to the database owner for recovery');

UPDATE public.booking_settings SET setting_value = '0' WHERE setting_key = 'shift_edge_buffer_minutes';
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id) VALUES
  ('bc211000-0000-4000-8000-000000000001'),
  ('bc211000-0000-4000-8000-000000000002');
INSERT INTO public.staff(id, user_id, first_name, last_name, role, status)
VALUES
  ('bc211000-0000-4000-8000-000000000011', 'bc211000-0000-4000-8000-000000000001', 'Shift', 'One', 'ADMINSTAFF', 'ACTIVE'),
  ('bc211000-0000-4000-8000-000000000012', 'bc211000-0000-4000-8000-000000000002', 'Shift', 'Two', 'TUTOR', 'ACTIVE');
UPDATE public.booking_settings SET setting_value = '0' WHERE setting_key = 'booking_buffer_minutes';

CREATE FUNCTION pg_temp.booking_time(minutes integer) RETURNS timestamptz
LANGUAGE sql AS $$
  SELECT ((current_date + 200)::timestamp + make_interval(mins => minutes)) AT TIME ZONE 'Australia/Adelaide';
$$;
INSERT INTO public.sessions(id, type, start_at, end_at, status)
VALUES ('bc211000-0000-4000-8000-000000000021', 'ADMIN_SHIFT', pg_temp.booking_time(600), pg_temp.booking_time(720), 'ACTIVE');
INSERT INTO public.sessions_staff(session_id, staff_id, type)
VALUES
  ('bc211000-0000-4000-8000-000000000021', 'bc211000-0000-4000-8000-000000000011', 'MAIN_TUTOR'),
  ('bc211000-0000-4000-8000-000000000021', 'bc211000-0000-4000-8000-000000000012', 'MAIN_TUTOR');

SELECT is((SELECT available_staff_ids FROM public.get_available_slots(
  current_date + 200, current_date + 200, 'TRIAL_SESSION', NULL, 30, false
) WHERE start_at = pg_temp.booking_time(600)),
  ARRAY['bc211000-0000-4000-8000-000000000011', 'bc211000-0000-4000-8000-000000000012']::uuid[],
  'a two-staff admin shift offers two trial staff without weekday or capability flags');

CREATE TEMP TABLE booked(name text PRIMARY KEY, result jsonb);
SELECT lives_ok($$INSERT INTO booked VALUES ('first', public.create_public_trial_booking(
  'First', 'Trial', 'first-shift-trial@example.test', NULL, 'SACE', pg_temp.booking_time(600), pg_temp.booking_time(630)
))$$, 'the first trial books against a shift staff member');
SELECT lives_ok($$INSERT INTO booked VALUES ('second', public.create_public_trial_booking(
  'Second', 'Trial', 'second-shift-trial@example.test', NULL, 'SACE', pg_temp.booking_time(600), pg_temp.booking_time(630)
))$$, 'a second trial can book at exactly the same time on the second shift staff member');
SELECT is((SELECT count(DISTINCT ss.staff_id) FROM public.sessions_staff ss
  JOIN booked b ON ss.session_id = (b.result->>'session_id')::uuid WHERE NOT ss.planned_absence),
  2::bigint, 'simultaneous trials are assigned to different staff members');
SELECT throws_ok($$SELECT public.create_public_trial_booking(
  'Third', 'Trial', 'third-shift-trial@example.test', NULL, 'SACE', pg_temp.booking_time(600), pg_temp.booking_time(630)
)$$, 'P0001', 'No staff available for this slot', 'a third simultaneous trial cannot exceed the shift capacity');

CREATE FUNCTION pg_temp.free_staff(minutes integer, session_kind public.session_type DEFAULT 'TRIAL_SESSION')
RETURNS uuid[] LANGUAGE sql AS $$
  SELECT available_staff_ids FROM public.get_available_slots(
    current_date + 200, current_date + 200, session_kind, NULL, 30, false
  ) WHERE start_at = pg_temp.booking_time(minutes);
$$;
CREATE FUNCTION pg_temp.book_case(case_name text, session_kind text, start_minute integer DEFAULT 600, end_minute integer DEFAULT 630)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO booked VALUES (case_name, public.create_public_trial_booking(
    case_name, 'Shift', case_name || '@example.test', NULL, 'SACE',
    pg_temp.booking_time(start_minute), pg_temp.booking_time(end_minute), session_kind
  ));
$$;

SELECT is(cardinality(pg_temp.free_staff(600)), NULL::integer, 'a fully occupied shift offers no more trial slots');
SELECT is(cardinality(pg_temp.free_staff(600, 'SUBSIDY_INTERVIEW')), NULL::integer,
  'trials also consume subsidy interview capacity');
UPDATE public.sessions SET status = 'INACTIVE'
WHERE id = (SELECT (result->>'session_id')::uuid FROM booked WHERE name = 'first');
SELECT is(cardinality(pg_temp.free_staff(600)), 1, 'cancelling one trial releases one staff member');
SELECT lives_ok($$SELECT pg_temp.book_case('mixed-subsidy', 'SUBSIDY_INTERVIEW')$$,
  'a subsidy interview can use the remaining staff beside an existing trial');
SELECT is((SELECT count(DISTINCT ss.staff_id) FROM public.sessions_staff ss
  JOIN public.sessions s ON s.id = ss.session_id
  WHERE s.start_at = pg_temp.booking_time(600) AND s.status = 'ACTIVE' AND s.type <> 'ADMIN_SHIFT'
    AND NOT ss.planned_absence), 2::bigint, 'mixed trial/subsidy bookings have different staff');
SELECT throws_ok($$SELECT pg_temp.book_case('mixed-overflow', 'SUBSIDY_INTERVIEW')$$,
  'P0001', 'No staff available for this slot', 'mixed bookings cannot exceed combined capacity');

UPDATE public.sessions SET status = 'INACTIVE' WHERE id IN (SELECT (result->>'session_id')::uuid FROM booked);
SELECT is(cardinality(pg_temp.free_staff(600)), 2, 'staffed shift windows supply capacity directly');
SELECT is((SELECT count(*) FROM public.get_available_slots(
  current_date + 200, current_date + 200, 'TRIAL_SESSION', NULL, 30, false
)), 4::bigint, 'the shift offers only complete duration-sized slots');
SELECT throws_ok($$SELECT pg_temp.book_case('partial-start', 'TRIAL_SESSION', 585, 615)$$,
  'P0001', 'No staff available for this slot', 'partial overlap before the shift cannot be booked');
SELECT throws_ok($$SELECT pg_temp.book_case('partial-end', 'SUBSIDY_INTERVIEW', 705, 735)$$,
  'P0001', 'No staff available for this slot', 'partial overlap after the shift cannot be booked');

INSERT INTO public.sessions(id, type, start_at, end_at, status) VALUES
  ('bc211000-0000-4000-8000-000000000022', 'ADMIN_SHIFT', pg_temp.booking_time(600), pg_temp.booking_time(720), 'ACTIVE');
INSERT INTO public.sessions_staff(session_id, staff_id, type) VALUES
  ('bc211000-0000-4000-8000-000000000022', 'bc211000-0000-4000-8000-000000000011', 'MAIN_TUTOR');
SELECT is(cardinality(pg_temp.free_staff(600)), 2, 'overlapping shifts do not double-count the same staff member');
UPDATE public.sessions SET status = 'INACTIVE' WHERE id = 'bc211000-0000-4000-8000-000000000022';
UPDATE public.sessions_staff SET planned_absence = true
WHERE session_id = 'bc211000-0000-4000-8000-000000000021' AND staff_id = 'bc211000-0000-4000-8000-000000000012';
SELECT is(cardinality(pg_temp.free_staff(600)), 1, 'staff absent from the admin shift do not provide capacity');
UPDATE public.sessions_staff SET planned_absence = false
WHERE session_id = 'bc211000-0000-4000-8000-000000000021';
UPDATE public.staff SET status = 'INACTIVE' WHERE id = 'bc211000-0000-4000-8000-000000000012';
SELECT is(cardinality(pg_temp.free_staff(600)), 1, 'inactive staff do not provide capacity');
UPDATE public.staff SET status = 'ACTIVE' WHERE id = 'bc211000-0000-4000-8000-000000000012';
UPDATE public.sessions SET status = 'INACTIVE' WHERE id = 'bc211000-0000-4000-8000-000000000021';
SELECT is(pg_temp.free_staff(600), NULL::uuid[], 'inactive shifts do not provide availability');
UPDATE public.sessions SET status = 'ACTIVE' WHERE id = 'bc211000-0000-4000-8000-000000000021';

INSERT INTO public.booking_staff_unavailability(staff_id, start_at, end_at)
SELECT id, pg_temp.booking_time(600), pg_temp.booking_time(720) FROM public.staff
WHERE id IN ('bc211000-0000-4000-8000-000000000011', 'bc211000-0000-4000-8000-000000000012');
SELECT is(cardinality(pg_temp.free_staff(600)), 2, 'staff blockouts are ignored for trial bookings');
SELECT is(cardinality(pg_temp.free_staff(600, 'SUBSIDY_INTERVIEW')), 2, 'staff blockouts are ignored for subsidy interviews');
INSERT INTO public.sessions(id, type, start_at, end_at, status)
VALUES ('bc211000-0000-4000-8000-000000000023', 'STAFF_INTERVIEW', pg_temp.booking_time(600), pg_temp.booking_time(630), 'ACTIVE');
INSERT INTO public.sessions_staff(session_id, staff_id, type)
VALUES ('bc211000-0000-4000-8000-000000000023', 'bc211000-0000-4000-8000-000000000011', 'MAIN_TUTOR');
SELECT is(pg_temp.free_staff(600), ARRAY['bc211000-0000-4000-8000-000000000012']::uuid[],
  'another active session removes exactly its assigned staff member');
UPDATE public.sessions_staff SET planned_absence = true WHERE session_id = 'bc211000-0000-4000-8000-000000000023';
SELECT is(cardinality(pg_temp.free_staff(600)), 2, 'a relieved assignment on another session does not block staff');
UPDATE public.sessions_staff SET planned_absence = false WHERE session_id = 'bc211000-0000-4000-8000-000000000023';
UPDATE public.sessions SET start_at = pg_temp.booking_time(570), end_at = pg_temp.booking_time(600)
WHERE id = 'bc211000-0000-4000-8000-000000000023';
SELECT is(cardinality(pg_temp.free_staff(600)), 2, 'adjacent sessions are allowed with zero configured gap');
UPDATE public.booking_settings SET setting_value = '15' WHERE setting_key = 'booking_buffer_minutes';
SELECT is(cardinality(pg_temp.free_staff(600)), 1, 'the configured gap excludes staff whose previous session just ended');
SELECT is(cardinality(pg_temp.free_staff(630)), 2, 'staff become eligible again after the gap');
UPDATE public.sessions SET start_at = pg_temp.booking_time(630), end_at = pg_temp.booking_time(660)
WHERE id = 'bc211000-0000-4000-8000-000000000023';
SELECT is(cardinality(pg_temp.free_staff(600)), 1, 'the gap is also enforced before a later session');
UPDATE public.sessions SET status = 'INACTIVE' WHERE id = 'bc211000-0000-4000-8000-000000000023';
UPDATE public.booking_settings SET setting_value = '0' WHERE setting_key = 'booking_buffer_minutes';

INSERT INTO public.slot_reservations(id, staff_id, session_type, start_at, end_at, expires_at)
VALUES ('bc211000-0000-4000-8000-000000000031', 'bc211000-0000-4000-8000-000000000011',
  'TRIAL_SESSION', pg_temp.booking_time(600), pg_temp.booking_time(630), now() + interval '10 minutes');
SELECT is(cardinality(pg_temp.free_staff(600)), 1, 'a live staff reservation consumes one place');
SELECT lives_ok($$SELECT public.create_booking_session(
  'TRIAL_SESSION', (SELECT (result->>'student_id')::uuid FROM booked WHERE name = 'first'),
  pg_temp.booking_time(600), pg_temp.booking_time(630), p_reservation_id := 'bc211000-0000-4000-8000-000000000031',
  p_bypass_date_restrictions := false
)$$, 'converting the matching reservation does not block itself');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.slot_reservations WHERE id = 'bc211000-0000-4000-8000-000000000031'),
  'converted reservations are consumed');
UPDATE public.sessions SET status = 'INACTIVE'
WHERE type = 'TRIAL_SESSION' AND start_at = pg_temp.booking_time(600);

SELECT throws_ok($$SELECT public.create_booking_session(
  'TRIAL_SESSION', (SELECT (result->>'student_id')::uuid FROM booked WHERE name = 'first'),
  pg_temp.booking_time(600), pg_temp.booking_time(630),
  p_staff_id := '00000000-0000-4000-8000-000000000001', p_bypass_date_restrictions := true
)$$, 'P0001', 'No staff available for this slot', 'an explicit staff ID cannot bypass shift eligibility');

SELECT lives_ok($$SELECT pg_temp.book_case('move-subsidy', 'SUBSIDY_INTERVIEW')$$,
  'a trial student can book a subsidy interview before rescheduling it');
SELECT lives_ok($$SELECT public.reschedule_session(
  (SELECT (result->>'session_id')::uuid FROM booked WHERE name = 'move-subsidy'),
  (SELECT (result->>'student_id')::uuid FROM booked WHERE name = 'move-subsidy'),
  'SUBSIDY_INTERVIEW', pg_temp.booking_time(615), pg_temp.booking_time(645),
  p_bypass_date_restrictions := false
)$$, 'rescheduling ignores its own old assignment, including partially overlapping time');
SELECT is((SELECT start_at FROM public.sessions WHERE id = (SELECT (result->>'session_id')::uuid FROM booked WHERE name = 'move-subsidy')),
  pg_temp.booking_time(615), 'rescheduling updates the existing session');
SELECT throws_ok($$SELECT public.reschedule_session(
  (SELECT (result->>'session_id')::uuid FROM booked WHERE name = 'move-subsidy'),
  (SELECT (result->>'student_id')::uuid FROM booked WHERE name = 'move-subsidy'),
  'SUBSIDY_INTERVIEW', pg_temp.booking_time(710), pg_temp.booking_time(740),
  p_bypass_date_restrictions := false
)$$, 'P0001', 'Failed to reschedule session: No staff available for this slot', 'rescheduling cannot leave shift coverage');
SELECT is((SELECT start_at FROM public.sessions WHERE id = (SELECT (result->>'session_id')::uuid FROM booked WHERE name = 'move-subsidy')),
  pg_temp.booking_time(615), 'failed rescheduling preserves the original booking');

UPDATE public.booking_settings SET setting_value = '201' WHERE setting_key = 'min_advance_booking_days';
SELECT is(pg_temp.free_staff(600), NULL::uuid[], 'minimum booking notice still restricts offered slots');
SELECT throws_ok($$SELECT pg_temp.book_case('notice-too-short', 'TRIAL_SESSION')$$,
  'P0001', 'No staff available for this slot', 'minimum notice is also enforced when booking directly');
SELECT throws_ok($$SELECT public.create_booking_session(
  'TRIAL_SESSION', (SELECT (result->>'student_id')::uuid FROM booked WHERE name = 'first'),
  pg_temp.booking_time(600), pg_temp.booking_time(630), p_bypass_date_restrictions := true
)$$, 'P0001', 'No staff available for this slot', 'an unprivileged bypass flag cannot skip trial/subsidy notice');
SELECT set_config('request.jwt.claims', '{"sub":"bc211000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.get_available_slots(
  current_date + 200, current_date + 200, 'SUBSIDY_INTERVIEW', NULL, 30, true
)), 0::bigint, 'suggested trial/subsidy slots retain notice while custom admin times can override it');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.booking_settings SET setting_value = '1' WHERE setting_key = 'min_advance_booking_days';

SELECT ok(has_table_privilege('admin_reporting_reader', 'admin_reporting.staff', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'admin_reporting.staff', 'SELECT'),
  'the reporting view retains its restricted grants');
SELECT ok(NOT has_function_privilege('authenticated', 'private.claim_admin_shift_booking_staff(timestamptz,timestamptz,uuid,uuid,uuid)', 'EXECUTE'),
  'internal staff assignment is not an authenticated public RPC');

INSERT INTO public.sessions(id, type, start_at, end_at, status)
VALUES ('bc211000-0000-4000-8000-000000000024', 'ADMIN_SHIFT', pg_temp.booking_time(780), pg_temp.booking_time(840), 'ACTIVE');
SELECT is(pg_temp.free_staff(780), NULL::uuid[], 'an admin shift with no assigned staff offers no slots');
INSERT INTO public.slot_reservations(id, staff_id, session_type, start_at, end_at, expires_at)
VALUES ('bc211000-0000-4000-8000-000000000032', 'bc211000-0000-4000-8000-000000000011',
  'SUBSIDY_INTERVIEW', pg_temp.booking_time(690), pg_temp.booking_time(720), now() - interval '1 minute');
SELECT is(cardinality(pg_temp.free_staff(690)), 2, 'expired reservations do not consume shift capacity');
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"bc211000-0000-4000-8000-000000000001"}', true);
SELECT lives_ok($$SELECT public.create_admin_trial_booking(
  'Admin', 'OutsideShift', NULL, pg_temp.booking_time(780), pg_temp.booking_time(810),
  'bc211000-0000-4000-8000-000000000001', p_student_email := 'admin-outside-shift@example.test',
  p_staff_id := 'bc211000-0000-4000-8000-000000000012'
)$$, 'authenticated manual admin booking remains an intentional shift override');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

UPDATE public.staff SET drafting_availability = true,
  availability_monday = true, availability_tuesday = true, availability_wednesday = true,
  availability_thursday = true, availability_friday = true,
  availability_saturday_am = true, availability_saturday_pm = true,
  availability_sunday_am = true, availability_sunday_pm = true
WHERE id = 'bc211000-0000-4000-8000-000000000011';
SELECT is(pg_temp.free_staff(540, 'DRAFTING'), NULL::uuid[],
  'weekly availability alone cannot create a Drafting slot');
SELECT is(pg_temp.free_staff(600, 'DRAFTING'), NULL::uuid[],
  'Drafting still honors staff blockouts inside the shift');

UPDATE public.sessions SET status = 'INACTIVE'
WHERE id = (SELECT (result->>'session_id')::uuid FROM booked WHERE name = 'move-subsidy');
DELETE FROM public.booking_staff_unavailability
WHERE staff_id = 'bc211000-0000-4000-8000-000000000011';
UPDATE public.booking_settings SET setting_value = '15' WHERE setting_key = 'shift_edge_buffer_minutes';
SELECT is(
  (SELECT array_agg(start_at ORDER BY start_at) FROM public.get_available_slots(
    current_date + 200, current_date + 200, 'DRAFTING', NULL, 30, false)),
  ARRAY[pg_temp.booking_time(615), pg_temp.booking_time(645), pg_temp.booking_time(675)],
  'Drafting starts at the buffered edge and fits each complete duration inside the shift');
SELECT is(
  (SELECT array_agg(start_at ORDER BY start_at) FROM public.get_available_slots(
    current_date + 200, current_date + 200, 'SUBSIDY_INTERVIEW', NULL, 30, false)),
  ARRAY[pg_temp.booking_time(615), pg_temp.booking_time(645), pg_temp.booking_time(675)],
  'the shift-edge buffer also applies to interviews');
SELECT is(public.get_booking_available_staff(pg_temp.booking_time(614), pg_temp.booking_time(644), 'DRAFTING'),
  ARRAY[]::uuid[], 'exact revalidation rejects a Drafting slot that starts inside the buffer');
SELECT is(public.get_booking_available_staff(pg_temp.booking_time(676), pg_temp.booking_time(706), 'DRAFTING'),
  ARRAY[]::uuid[], 'exact revalidation rejects a Drafting slot that ends inside the buffer');
SELECT is(public.get_booking_available_staff(pg_temp.booking_time(675), pg_temp.booking_time(705), 'DRAFTING'),
  ARRAY['bc211000-0000-4000-8000-000000000011']::uuid[],
  'an appointment ending exactly on the buffered edge is allowed for the drafting-enabled staff member');
SELECT is(public.get_booking_available_staff(pg_temp.booking_time(675), pg_temp.booking_time(705), 'DRAFTING',
  'bc211000-0000-4000-8000-000000000099'), ARRAY[]::uuid[],
  'a staffed shift does not bypass Drafting subject eligibility');

SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT no_plan();
UPDATE public.booking_settings SET setting_value = '0' WHERE setting_key = 'shift_edge_buffer_minutes';
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

INSERT INTO auth.users(id) VALUES ('bc213000-0000-4000-8000-000000000001');
INSERT INTO public.staff(id,user_id,first_name,last_name,role,status)
VALUES ('bc213000-0000-4000-8000-000000000011','bc213000-0000-4000-8000-000000000001','Context','Staff','ADMINSTAFF','ACTIVE');
CREATE FUNCTION pg_temp.booking_time(minutes integer) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT (current_date + 250)::timestamp AT TIME ZONE 'Australia/Adelaide' + make_interval(mins => minutes);
$$;
UPDATE public.booking_settings SET setting_value='0' WHERE setting_key='booking_buffer_minutes';
INSERT INTO public.sessions(id,type,start_at,end_at,status)
VALUES ('bc213000-0000-4000-8000-000000000021','ADMIN_SHIFT',pg_temp.booking_time(540),pg_temp.booking_time(720),'ACTIVE');
INSERT INTO public.sessions_staff(session_id,staff_id,type)
VALUES ('bc213000-0000-4000-8000-000000000021','bc213000-0000-4000-8000-000000000011','MAIN_TUTOR');
CREATE TEMP TABLE original AS SELECT public.create_public_trial_booking(
  'Context','Student','context-student@example.test',NULL,'SACE',pg_temp.booking_time(555),pg_temp.booking_time(600)
) AS result;

SELECT is((SELECT available_staff_ids FROM public.get_available_slots(
  current_date+250,current_date+250,'TRIAL_SESSION',NULL,45,false
) WHERE start_at=pg_temp.booking_time(540)), NULL::uuid[], 'the original appointment correctly blocks a separate new booking');

SELECT is((SELECT available_staff_ids FROM public.get_booking_available_slots(
  current_date+250,current_date+250,'TRIAL_SESSION',NULL,45,false,
  (SELECT (result->>'session_id')::uuid FROM original),NULL
) WHERE start_at=pg_temp.booking_time(540)), ARRAY['bc213000-0000-4000-8000-000000000011']::uuid[],
  'rescheduling offers the earlier grid slot when only the original appointment conflicts');

UPDATE public.sessions SET status='INACTIVE' WHERE id=(SELECT (result->>'session_id')::uuid FROM original);
CREATE TEMP TABLE held AS SELECT * FROM public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_session_type=>'TRIAL_SESSION',
  p_reserved_by=>'bc213000-0000-4000-8000-000000000001'
);
SELECT is((SELECT staff_id FROM held),'bc213000-0000-4000-8000-000000000011'::uuid,
  'a hold with no requested staff claims one eligible staff member');
SELECT is((SELECT available_staff_ids FROM public.get_available_slots(
  current_date+250,current_date+250,'SUBSIDY_INTERVIEW',NULL,45,false
) WHERE start_at=pg_temp.booking_time(540)),NULL::uuid[], 'a trial hold consumes the shared subsidy capacity');
SELECT throws_ok($$SELECT public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_session_type=>'SUBSIDY_INTERVIEW',
  p_reserved_by=>'bc213000-0000-4000-8000-000000000001')$$,'P0001','No staff available for this slot',
  'a second hold cannot claim the occupied staff member');
SELECT is((SELECT available_staff_ids FROM public.get_booking_available_slots(
  current_date+250,current_date+250,'TRIAL_SESSION',NULL,45,false,NULL,(SELECT id FROM held)
) WHERE start_at=pg_temp.booking_time(540)),ARRAY['bc213000-0000-4000-8000-000000000011']::uuid[],
  'the holder can see their own reserved slot');

UPDATE public.booking_settings SET setting_value='15' WHERE setting_key='booking_buffer_minutes';
SELECT is(public.get_booking_available_staff(pg_temp.booking_time(585),pg_temp.booking_time(630),'SUBSIDY_INTERVIEW'),
  '{}'::uuid[],'a live hold enforces the configured gap for another booking type');
SELECT is(public.get_booking_available_staff(pg_temp.booking_time(600),pg_temp.booking_time(645),'SUBSIDY_INTERVIEW'),
  ARRAY['bc213000-0000-4000-8000-000000000011']::uuid[],'a hold releases staff after its configured gap');
SELECT throws_ok($$SELECT public.create_booking_session(
  p_session_type=>'SUBSIDY_INTERVIEW',p_student_id=>(SELECT (result->>'student_id')::uuid FROM original),
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_reservation_id=>(SELECT id FROM held)
)$$,'P0001','Booking type or subject does not match reservation','a hold cannot be converted to a different meeting type');
SELECT lives_ok($$SELECT public.create_booking_session(
  p_session_type=>'TRIAL_SESSION',p_student_id=>(SELECT (result->>'student_id')::uuid FROM original),
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_reservation_id=>(SELECT id FROM held)
)$$,'a holder can convert its own capacity into an appointment');
SELECT ok(NOT EXISTS(SELECT 1 FROM public.slot_reservations WHERE id=(SELECT id FROM held)), 'conversion consumes the hold');
UPDATE public.sessions SET status='INACTIVE' WHERE type='TRIAL_SESSION' AND start_at=pg_temp.booking_time(540);
UPDATE public.booking_settings SET setting_value='0' WHERE setting_key='booking_buffer_minutes';
CREATE TEMP TABLE replacement_hold AS SELECT * FROM public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_session_type=>'TRIAL_SESSION',
  p_reserved_by=>'bc213000-0000-4000-8000-000000000001');
SELECT lives_ok($$SELECT public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(585),p_end_at=>pg_temp.booking_time(630),p_session_type=>'TRIAL_SESSION',
  p_reservation_id=>(SELECT id FROM replacement_hold),p_reserved_by=>'bc213000-0000-4000-8000-000000000001')$$,
  'a user can atomically move their own hold without blocking themselves');
SELECT is((SELECT start_at FROM public.slot_reservations WHERE id=(SELECT id FROM replacement_hold)),pg_temp.booking_time(585),
  'a moved hold keeps its identity and updates its interval');
UPDATE public.slot_reservations SET expires_at=now()-interval '1 second' WHERE id=(SELECT id FROM replacement_hold);
SELECT is(cardinality(public.get_booking_available_staff(pg_temp.booking_time(585),pg_temp.booking_time(630),'TRIAL_SESSION')),1,
  'an expired hold no longer occupies staff capacity');
SELECT is((SELECT array_agg((start_at AT TIME ZONE 'Australia/Adelaide')::time ORDER BY start_at)
  FROM public.get_available_slots(current_date+250,current_date+250,'TRIAL_SESSION',NULL,45,false)),
  ARRAY['09:00','09:45','10:30','11:15']::time[],'normal calendars retain duration-spaced starts');

INSERT INTO auth.users(id) VALUES ('bc213000-0000-4000-8000-000000000002');
CREATE TEMP TABLE other_user_hold AS SELECT * FROM public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(630),p_end_at=>pg_temp.booking_time(675),p_session_type=>'TRIAL_SESSION',
  p_reserved_by=>'bc213000-0000-4000-8000-000000000001');
UPDATE public.students SET user_id='bc213000-0000-4000-8000-000000000002',status='ACTIVE'
WHERE id=(SELECT (result->>'student_id')::uuid FROM original);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"bc213000-0000-4000-8000-000000000002"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_session_type=>'TRIAL_SESSION',
  p_reserved_by=>'bc213000-0000-4000-8000-000000000002')$$,'42501','Active AdminStaff access required',
  'a Student must create their own hold through the HTTP API');
RESET ROLE;

SELECT throws_ok($$SELECT public.create_booking_session(
  p_session_type=>'TRIAL_SESSION',p_student_id=>(SELECT (result->>'student_id')::uuid FROM original),
  p_start_at=>'2020-01-01 09:15+10:30',p_end_at=>'2020-01-01 10:00+10:30',
  p_staff_id=>'bc213000-0000-4000-8000-000000000011',
  p_created_by=>'bc213000-0000-4000-8000-000000000001',p_bypass_date_restrictions=>true
)$$,'P0001','No staff available for this slot','a student cannot impersonate an admin with bypass or created_by fields');
SELECT throws_ok($$SELECT public.get_booking_available_slots(current_date+250,current_date+250,'TRIAL_SESSION',
  NULL,45,false,'bc213000-0000-4000-8000-000000000021',NULL)$$,'P0001','Original session not found or forbidden',
  'calendar context cannot exclude an unrelated admin shift');
SELECT throws_ok($$SELECT public.reserve_booking_slot(
  p_start_at=>pg_temp.booking_time(540),p_end_at=>pg_temp.booking_time(585),p_session_type=>'TRIAL_SESSION',
  p_reserved_by=>'bc213000-0000-4000-8000-000000000001')$$,'42501','Active AdminStaff access required','a student cannot create another user''s hold');
SELECT throws_ok($$SELECT public.create_booking_session(
  p_session_type=>'TRIAL_SESSION',p_student_id=>(SELECT (result->>'student_id')::uuid FROM original),
  p_start_at=>pg_temp.booking_time(630),p_end_at=>pg_temp.booking_time(675),p_reservation_id=>(SELECT id FROM other_user_hold)
)$$,'P0001','Reservation does not belong to caller','a student cannot convert another user''s hold');
SELECT throws_ok($$SELECT public.get_booking_available_slots(current_date+250,current_date+250,'TRIAL_SESSION',
  NULL,45,false,NULL,(SELECT id FROM other_user_hold))$$,'P0001','Reservation expired, not found or forbidden',
  'calendar context cannot exclude another user''s hold');

DELETE FROM public.opening_hours;
INSERT INTO public.opening_hours(day_of_week,start_time,end_time,is_active)
SELECT day,'09:00'::time,'17:00'::time,true FROM generate_series(0,6) day;
UPDATE public.staff SET drafting_availability=true,availability_monday=true,availability_tuesday=true,
  availability_wednesday=true,availability_thursday=true,availability_friday=true,availability_saturday_am=true,
  availability_saturday_pm=true,availability_sunday_am=true,availability_sunday_pm=true
WHERE id='bc213000-0000-4000-8000-000000000011';
INSERT INTO public.staff_subjects(staff_id,subject_id)
SELECT 'bc213000-0000-4000-8000-000000000011',id FROM public.subjects ORDER BY id LIMIT 1 ON CONFLICT DO NOTHING;
CREATE TEMP TABLE drafting AS SELECT public.create_booking_session(
  'DRAFTING',(SELECT (result->>'student_id')::uuid FROM original),pg_temp.booking_time(555),pg_temp.booking_time(600),
  p_subject_id=>(SELECT id FROM public.subjects ORDER BY id LIMIT 1)) id;
SELECT is((SELECT available_staff_ids FROM public.get_booking_available_slots(current_date+250,current_date+250,
  'DRAFTING',(SELECT id FROM public.subjects ORDER BY id LIMIT 1),45,false,(SELECT id FROM drafting),NULL)
  WHERE start_at=pg_temp.booking_time(540)),ARRAY['bc213000-0000-4000-8000-000000000011']::uuid[],
  'a drafting reschedule calendar also excludes its original appointment');
SELECT lives_ok($$SELECT public.reschedule_session((SELECT id FROM drafting),
  (SELECT (result->>'student_id')::uuid FROM original),'DRAFTING',pg_temp.booking_time(540),pg_temp.booking_time(585),
  p_subject_id=>(SELECT id FROM public.subjects ORDER BY id LIMIT 1))$$,'a drafting appointment can move to an overlapping earlier grid slot');

SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"bc213000-0000-4000-8000-000000000001"}',true);
SELECT lives_ok($$SELECT public.create_booking_session(
  p_session_type=>'TRIAL_SESSION',p_student_id=>(SELECT (result->>'student_id')::uuid FROM original),
  p_start_at=>'2020-01-01 09:15+10:30',p_end_at=>'2020-01-01 10:00+10:30',
  p_staff_id=>'bc213000-0000-4000-8000-000000000011',p_bypass_date_restrictions=>true
)$$,'an authenticated admin can book a past appointment outside any shift');
SELECT lives_ok(format($sql$SELECT public.create_booking_session(
  p_session_type=>%L::public.session_type,p_student_id=>%L::uuid,
  p_start_at=>'2020-01-01 09:15+10:30',p_end_at=>'2020-01-01 10:00+10:30',
  p_staff_id=>'bc213000-0000-4000-8000-000000000011',p_subject_id=>%L::uuid,p_bypass_date_restrictions=>true)
  $sql$,kind,(SELECT result->>'student_id' FROM original),CASE WHEN kind='DRAFTING' THEN (SELECT id::text FROM public.subjects LIMIT 1) END),
  'admin override also permits '||kind||' despite a busy staff member') FROM unnest(ARRAY['DRAFTING','SUBSIDY_INTERVIEW']) kind;
SELECT lives_ok($$SELECT public.create_admin_trial_booking(
  'Override','NewStudent',NULL,'2020-01-01 09:15+10:30','2020-01-01 10:00+10:30',
  'bc213000-0000-4000-8000-000000000001',p_student_email=>'override-new-student@example.test',
  p_staff_id=>'bc213000-0000-4000-8000-000000000011')$$,'admin new-student booking uses the same availability override');
CREATE TEMP TABLE near_appointment AS SELECT public.create_booking_session(
  'TRIAL_SESSION',(SELECT (result->>'student_id')::uuid FROM original),now()+interval '1 hour',now()+interval '2 hours',
  p_staff_id=>'bc213000-0000-4000-8000-000000000011',p_bypass_date_restrictions=>true) id;
UPDATE public.booking_settings SET setting_value='2' WHERE setting_key='min_advance_booking_days';
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"bc213000-0000-4000-8000-000000000002"}',true);
SELECT throws_ok($$SELECT public.reschedule_session(
  (SELECT id FROM near_appointment),(SELECT (result->>'student_id')::uuid FROM original),'TRIAL_SESSION',
  pg_temp.booking_time(540),pg_temp.booking_time(585),p_bypass_date_restrictions=>true)$$,
  'P0001','Failed to reschedule session: Sessions cannot be changed within minimum booking notice',
  'self-service rescheduling enforces notice against the original appointment');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"bc213000-0000-4000-8000-000000000001"}',true);
SELECT lives_ok($$SELECT public.reschedule_session(
  (SELECT id FROM near_appointment),(SELECT (result->>'student_id')::uuid FROM original),'TRIAL_SESSION',
  '2020-01-01 09:15+10:30','2020-01-01 10:00+10:30',p_staff_id=>'bc213000-0000-4000-8000-000000000011',
  p_bypass_date_restrictions=>true)$$,'an admin can override original and destination notice when rescheduling');
SELECT ok(NOT has_function_privilege('anon','public.reserve_booking_slot(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid,uuid,uuid)','EXECUTE'),
  'anonymous callers cannot create staff-capacity holds');

SELECT * FROM finish();
ROLLBACK;

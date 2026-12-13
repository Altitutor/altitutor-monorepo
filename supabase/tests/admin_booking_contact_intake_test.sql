BEGIN;
SELECT no_plan();
INSERT INTO auth.users(id) VALUES('bc210a00-0000-4000-8000-000000000001'),('bc210a00-0000-4000-8000-000000000002');
INSERT INTO public.staff(id,user_id,first_name,last_name,role,status) VALUES
('bc210a00-0000-4000-8000-000000000011','bc210a00-0000-4000-8000-000000000001','Intake','Admin','ADMINSTAFF','ACTIVE'),
('bc210a00-0000-4000-8000-000000000012','bc210a00-0000-4000-8000-000000000002','Intake','Tutor','TUTOR','ACTIVE');
INSERT INTO public.students(id,first_name,last_name,email,phone,status) VALUES
('bc210a00-0000-4000-8000-000000000021','Original','Owner','admin-shared@example.test','+61412345001','ACTIVE');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"bc210a00-0000-4000-8000-000000000001"}',true);
CREATE TEMP TABLE created AS SELECT public.create_admin_student_intake(
 '{"first_name":"New","last_name":"Intake","email":"admin-shared@example.test","phone":"0412 345 001","status":"TRIAL"}',
 '[{"first_name":"New","last_name":"Parent","email":"admin-parent@example.test","phone":"0412 345 001"}]',ARRAY[]::uuid[]) id;
SELECT is((SELECT count(*) FROM public.students WHERE email='admin-shared@example.test'),2::bigint,'admin booking can capture a shared email as separate intake');
SELECT is((SELECT phone FROM public.students WHERE id='bc210a00-0000-4000-8000-000000000021'),'+61412345001','admin intake preserves original phone ownership');
SELECT is((SELECT phone FROM public.students WHERE id=(SELECT id FROM created)),NULL::text,'admin intake does not claim another person phone');
SELECT is((SELECT count(*) FROM public.parents_students WHERE student_id=(SELECT id FROM created)),1::bigint,'admin intake captures the parent atomically');
SELECT ok(EXISTS(SELECT 1 FROM public.notes WHERE target_id=(SELECT id FROM created) AND is_alert),'admin shared details are retained in staff alerts');
CREATE TEMP TABLE family AS SELECT public.create_admin_student_intake(
 '{"first_name":"Family","last_name":"Intake","email":"family-admin@example.test","phone":"0412 345 002","status":"TRIAL"}',
 '[{"first_name":"Family","last_name":"Parent","email":"family-admin-parent@example.test","phone":"0412 345 002"}]',ARRAY[]::uuid[]) id;
SELECT is((SELECT phone FROM public.parents WHERE email='family-admin-parent@example.test'),'+61412345002','new admin family number stays on Parent');
SELECT is((SELECT phone FROM public.students WHERE id=(SELECT id FROM family)),NULL::text,'shared family phone is omitted from Student');
SELECT is((SELECT registration_contact_details->>'student_phone' FROM public.students WHERE id=(SELECT id FROM family)),'0412 345 002','admin raw phone survives into registration');
SELECT throws_ok($$SELECT public.create_admin_student_intake(
 '{"id":"bc210a00-0000-4000-8000-000000000031","first_name":"Rollback","phone":"0412 345 003"}',
 '[{"existing_id":"bc210a00-0000-4000-8000-000000000099"}]',ARRAY[]::uuid[])$$,
 'P0001','Selected parent is unavailable','a missing selected parent rejects the whole atomic intake');
SELECT ok(NOT EXISTS(SELECT 1 FROM public.students WHERE id='bc210a00-0000-4000-8000-000000000031')
 AND NOT EXISTS(SELECT 1 FROM public.contacts WHERE phone_e164='+61412345003'),'failed intake leaves neither a partial Student nor a claimed phone');
SELECT lives_ok($$SELECT public.create_admin_trial_booking('Legacy','Shared','0412 345 001',now()+interval '200 days',now()+interval '200 days 1 hour',
 'bc210a00-0000-4000-8000-000000000001',p_student_email=>'admin-shared@example.test',p_skip_parent_details=>false,
 p_parent_first_name=>'Legacy',p_parent_last_name=>'Parent',p_parent_email=>'family-admin-parent@example.test',p_parent_phone=>'0412 345 001',
 p_staff_id=>'bc210a00-0000-4000-8000-000000000011')$$,'legacy admin trial RPC also accepts shared contact details');
SELECT is((SELECT count(*) FROM public.parents WHERE email='family-admin-parent@example.test'),2::bigint,'legacy admin trial does not automatically reuse a parent by email');
SELECT lives_ok($$SELECT public.create_admin_student_intake(
 '{"id":"bc210a00-0000-4000-8000-000000000041","first_name":"Retry","email":"admin-retry@example.test"}',
 '[{"first_name":"Retry","last_name":"Parent","email":"admin-retry-parent@example.test"}]',ARRAY[]::uuid[])$$,'admin intake accepts an explicit request identity');
SELECT lives_ok($$SELECT public.create_admin_student_intake(
 '{"id":"bc210a00-0000-4000-8000-000000000041","first_name":"Retry","email":"admin-retry@example.test"}',
 '[{"first_name":"Retry","last_name":"Parent","email":"admin-retry-parent@example.test"}]',ARRAY[]::uuid[])$$,'retrying a committed request returns the same Student');
SELECT is((SELECT count(*) FROM public.parents WHERE email='admin-retry-parent@example.test'),1::bigint,'request retry does not create another parent');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"bc210a00-0000-4000-8000-000000000002"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.create_admin_student_intake('{"first_name":"Forbidden"}','[]',ARRAY[]::uuid[])$$,'42501','Active AdminStaff access required','Tutor cannot create admin intake directly');
SELECT throws_ok($$SELECT public.reserve_booking_slot(now()+interval '3 days',now()+interval '3 days 1 hour','TRIAL_SESSION')$$,'42501','Active AdminStaff access required','Tutor cannot write capacity holds outside its HTTP API');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

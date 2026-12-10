BEGIN;
SELECT no_plan();
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.students(id,first_name,last_name,email,phone,status) VALUES
('bc210100-0000-4000-8000-000000000001','Phone','Owner','owner-registration@example.test','+61412345678','ACTIVE'),
('bc210100-0000-4000-8000-000000000002','Shared','Registration','shared-registration@example.test',NULL,'TRIAL'),
('bc210100-0000-4000-8000-000000000004','Returning','Student','returning-registration@example.test','+61412345679','TRIAL');
UPDATE public.students SET registration_public_token='dev210registration0000' WHERE id='bc210100-0000-4000-8000-000000000002';
CREATE TEMP TABLE completed AS SELECT public.complete_student_registration_public(
 p_token=>'dev210registration0000',p_student_first_name=>'Shared',p_student_last_name=>'Registration',
 p_student_email=>'shared-registration@example.test',p_student_phone=>'0412 345 678',p_availability_monday=>true,
 p_parents=>'[{"first_name":"Shared","last_name":"Parent","email":"shared-parent-registration@example.test","phone":"0412 345 678"}]'::jsonb
) result;
SELECT is((SELECT result->>'success' FROM completed),'true','registration accepts a number already owned by another Student');
SELECT is((SELECT phone FROM public.students WHERE id='bc210100-0000-4000-8000-000000000001'),'+61412345678','registration preserves the original owner');
SELECT is((SELECT phone FROM public.students WHERE id='bc210100-0000-4000-8000-000000000002'),NULL::text,'shared number does not claim messaging ownership');
SELECT ok(EXISTS(SELECT 1 FROM public.notes WHERE target_id='bc210100-0000-4000-8000-000000000002' AND is_alert),'shared registration contacts are flagged for staff review');
SELECT is((SELECT registration_contact_details->>'student_phone' FROM public.students WHERE id='bc210100-0000-4000-8000-000000000002'),
 '0412 345 678','registration retains submitted shared phone for form reloads');
SELECT is((SELECT count(*) FROM public.parents_students WHERE student_id='bc210100-0000-4000-8000-000000000002'),1::bigint,'a parent is linked despite shared phone');
INSERT INTO auth.users(id,email) VALUES('bc210100-0000-4000-8000-000000000003','occupied-login@example.test');
SELECT is(public.check_registration_login_email('bc210100-0000-4000-8000-000000000002','occupied-login@example.test'),false,'occupied login email is detectable at the early registration step');
SELECT is(public.check_registration_login_email('bc210100-0000-4000-8000-000000000002','free-login@example.test'),true,'separate unused login email is eligible');
SELECT ok(NOT has_function_privilege('anon','public.check_registration_login_email(uuid,text)','EXECUTE'),'anonymous callers cannot enumerate login emails directly');
SELECT ok(NOT has_function_privilege('authenticated','public.check_registration_login_email(uuid,text)','EXECUTE'),'ordinary authenticated callers cannot enumerate login emails directly');
UPDATE public.students SET registration_public_token='dev210returning0000000' WHERE id='bc210100-0000-4000-8000-000000000004';
CREATE TEMP TABLE returned AS SELECT public.complete_student_registration_public(
 p_token=>'dev210returning0000000',p_student_first_name=>'Returning',p_student_last_name=>'Student',
 p_student_email=>'returning-registration@example.test',p_student_phone=>'0412 345 678',p_availability_monday=>true,
 p_parents=>'[{"first_name":"Returning","last_name":"Parent","email":"returning-parent-registration@example.test","phone":"0412 345 680"}]'::jsonb
) result;
SELECT is((SELECT result->>'success' FROM returned),'true','registration still accepts shared contact intake for a student with a canonical phone');
SELECT is((SELECT phone FROM public.students WHERE id='bc210100-0000-4000-8000-000000000004'),'+61412345679',
 'conflicting intake preserves the registering student''s canonical phone');
SELECT is((SELECT student_id FROM public.contacts WHERE phone_e164='+61412345679'),'bc210100-0000-4000-8000-000000000004'::uuid,
 'conflicting intake preserves the registering student''s messaging ownership');
SELECT is((SELECT registration_contact_details->>'student_phone' FROM public.students WHERE id='bc210100-0000-4000-8000-000000000004'),
 '0412 345 678','staff can still review the requested shared number');
SELECT * FROM finish();
ROLLBACK;

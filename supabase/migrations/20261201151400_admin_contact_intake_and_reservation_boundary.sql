CREATE OR REPLACE FUNCTION public.reserve_booking_slot(
  p_start_at timestamptz,p_end_at timestamptz,p_session_type public.session_type,
  p_subject_id uuid DEFAULT NULL,p_staff_id uuid DEFAULT NULL,p_original_session_id uuid DEFAULT NULL,
  p_reservation_id uuid DEFAULT NULL,p_reserved_by uuid DEFAULT auth.uid()
) RETURNS public.slot_reservations LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE assigned_staff_id uuid; held public.slot_reservations;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' AND NOT public.is_adminstaff_active() THEN
    RAISE EXCEPTION 'Active AdminStaff access required' USING ERRCODE='42501';
  END IF;
  IF p_reserved_by IS NULL OR ((SELECT auth.role()) IS DISTINCT FROM 'service_role'
    AND p_reserved_by IS DISTINCT FROM (SELECT auth.uid())) THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_reservation_id IS NOT NULL THEN
    SELECT * INTO held FROM public.slot_reservations WHERE id=p_reservation_id
      AND reserved_by=p_reserved_by AND expires_at>now() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reservation expired, not found or forbidden'; END IF;
  END IF;
  PERFORM private.assert_booking_context(p_session_type,p_original_session_id,NULL);
  assigned_staff_id:=private.claim_booking_staff(p_session_type,p_start_at,p_end_at,p_subject_id,
    p_staff_id,p_original_session_id,p_reservation_id);
  IF p_reservation_id IS NULL THEN
    INSERT INTO public.slot_reservations(start_at,end_at,session_type,subject_id,staff_id,reserved_by,expires_at)
    VALUES(p_start_at,p_end_at,p_session_type,p_subject_id,assigned_staff_id,p_reserved_by,now()+interval '10 minutes')
    RETURNING * INTO held;
  ELSE
    UPDATE public.slot_reservations SET start_at=p_start_at,end_at=p_end_at,session_type=p_session_type,
      subject_id=p_subject_id,staff_id=assigned_staff_id,expires_at=now()+interval '10 minutes'
    WHERE id=p_reservation_id RETURNING * INTO held;
  END IF;
  RETURN held;
END;
$$;
REVOKE ALL ON FUNCTION private.claim_booking_staff(public.session_type,timestamptz,timestamptz,uuid,uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.reserve_booking_slot(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_booking_slot(timestamptz,timestamptz,public.session_type,uuid,uuid,uuid,uuid,uuid)
TO authenticated,service_role;

-- Admin web can capture shared contacts without weakening global ownership.
CREATE FUNCTION public.create_admin_student_intake(p_student jsonb,p_parents jsonb DEFAULT '[]'::jsonb,p_subject_ids uuid[] DEFAULT '{}'::uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
#variable_conflict use_variable
DECLARE student_id uuid:=COALESCE((p_student->>'id')::uuid,gen_random_uuid()); actor uuid;
 parent jsonb; parent_id uuid; parent_ids uuid[]:='{}'; contact_phone text; intake_parents jsonb:='[]';
 alerts text[]:='{}'; email_value text:=NULLIF(btrim(p_student->>'email'),'');
BEGIN
 IF NOT public.is_adminstaff_active() THEN RAISE EXCEPTION 'Active AdminStaff access required' USING ERRCODE='42501'; END IF;
 actor:=public.current_staff_id();
 IF NULLIF(btrim(p_student->>'first_name'),'') IS NULL THEN RAISE EXCEPTION 'First name is required'; END IF;
 FOR contact_phone IN SELECT DISTINCT public.standardize_phone_e164(value) FROM (
  SELECT p_student->>'phone' value UNION ALL SELECT item->>'phone' FROM jsonb_array_elements(p_parents) item
 ) supplied WHERE NULLIF(btrim(value),'') IS NOT NULL ORDER BY 1 LOOP
  IF NOT public.validate_phone_e164(contact_phone) THEN RAISE EXCEPTION 'Enter a valid phone number'; END IF;
  INSERT INTO public.contacts(phone_e164,contact_type) VALUES(contact_phone,'LEAD') ON CONFLICT(phone_e164) DO NOTHING;
  PERFORM 1 FROM public.contacts WHERE phone_e164=contact_phone FOR UPDATE;
 END LOOP;
 IF email_value IS NOT NULL AND (EXISTS(SELECT 1 FROM public.students WHERE deleted_at IS NULL AND lower(email)=lower(email_value))
  OR EXISTS(SELECT 1 FROM public.parents WHERE deleted_at IS NULL AND lower(email)=lower(email_value))
  OR EXISTS(SELECT 1 FROM public.staff WHERE deleted_at IS NULL AND lower(email)=lower(email_value))) THEN
  alerts:=array_append(alerts,'Shared student email supplied at admin intake. Review possible matches before linking or merging.');
 END IF;
 INSERT INTO public.students(id,first_name,last_name,email,phone,birthday,school,curriculum,year_level,status,created_by,
 availability_monday,availability_tuesday,availability_wednesday,availability_thursday,availability_friday,
 availability_saturday_am,availability_saturday_pm,availability_sunday_am,availability_sunday_pm)
 VALUES(student_id,btrim(p_student->>'first_name'),COALESCE(p_student->>'last_name',''),email_value,NULL,
 NULLIF(p_student->>'birthday','')::date,NULLIF(p_student->>'school',''),NULLIF(p_student->>'curriculum',''),
 NULLIF(p_student->>'year_level','')::integer,COALESCE(p_student->>'status','TRIAL'),actor,
 COALESCE((p_student->>'availability_monday')::boolean,false),COALESCE((p_student->>'availability_tuesday')::boolean,false),
 COALESCE((p_student->>'availability_wednesday')::boolean,false),COALESCE((p_student->>'availability_thursday')::boolean,false),
 COALESCE((p_student->>'availability_friday')::boolean,false),COALESCE((p_student->>'availability_saturday_am')::boolean,false),
 COALESCE((p_student->>'availability_saturday_pm')::boolean,false),COALESCE((p_student->>'availability_sunday_am')::boolean,false),
 COALESCE((p_student->>'availability_sunday_pm')::boolean,false));
 FOR parent IN SELECT * FROM jsonb_array_elements(p_parents) LOOP
  parent_id:=NULL;
  IF NULLIF(parent->>'existing_id','') IS NOT NULL THEN
   SELECT id INTO parent_id FROM public.parents WHERE id=(parent->>'existing_id')::uuid AND deleted_at IS NULL;
   IF parent_id IS NULL THEN RAISE EXCEPTION 'Selected parent is unavailable'; END IF;
   IF NULLIF(parent->>'phone','') IS NOT NULL AND public.standardize_phone_e164(parent->>'phone') IS DISTINCT FROM
    (SELECT phone FROM public.parents WHERE id=parent_id) THEN
    alerts:=array_append(alerts,'Parent phone supplied at admin intake: ' || (parent->>'phone') || '. Existing parent contact details retained; review this submission.');
   END IF;
  ELSIF COALESCE(NULLIF(btrim(parent->>'first_name'),''),NULLIF(btrim(parent->>'last_name'),''),NULLIF(btrim(parent->>'email'),''),NULLIF(btrim(parent->>'phone'),'')) IS NOT NULL THEN
   IF NULLIF(parent->>'email','') IS NOT NULL AND (EXISTS(SELECT 1 FROM public.parents WHERE deleted_at IS NULL AND lower(email)=lower(parent->>'email'))
    OR EXISTS(SELECT 1 FROM public.students WHERE deleted_at IS NULL AND id<>student_id AND lower(email)=lower(parent->>'email'))
    OR EXISTS(SELECT 1 FROM public.staff WHERE deleted_at IS NULL AND lower(email)=lower(parent->>'email'))) THEN
    alerts:=array_append(alerts,'Shared parent email supplied at admin intake. Review possible matches before linking or merging.');
   END IF;
   INSERT INTO public.parents(first_name,last_name,email,phone,created_by)
   VALUES(COALESCE(parent->>'first_name',''),COALESCE(parent->>'last_name',''),NULLIF(btrim(parent->>'email'),''),
    private.registration_profile_phone(student_id,parent->>'phone','Parent',NULL),actor) RETURNING id INTO parent_id;
  END IF;
  IF parent_id IS NOT NULL THEN
   parent_ids:=array_append(parent_ids,parent_id);
   INSERT INTO public.parents_students(student_id,parent_id) VALUES(student_id,parent_id) ON CONFLICT DO NOTHING;
   intake_parents:=intake_parents || jsonb_build_array(parent || jsonb_build_object('id',parent_id));
  END IF;
 END LOOP;
 UPDATE public.students SET phone=private.registration_profile_phone(student_id,p_student->>'phone','Student',student_id),
  registration_contact_details=jsonb_build_object('student_phone',p_student->>'phone','parents',intake_parents)
 WHERE id=student_id;
 INSERT INTO public.students_subjects(student_id,subject_id,created_by)
 SELECT student_id,subject,actor FROM unnest(p_subject_ids) subject ON CONFLICT DO NOTHING;
 IF cardinality(alerts)>0 THEN
  INSERT INTO public.notes(target_type,target_id,note,is_alert,created_by)
  VALUES('students',student_id,jsonb_build_object('type','doc','content',(
   SELECT jsonb_agg(jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',value)))) FROM unnest(alerts) value)),true,actor);
 END IF;
 RETURN student_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_admin_student_intake(jsonb,jsonb,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_admin_student_intake(jsonb,jsonb,uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_admin_trial_booking(
 p_student_first_name text,p_student_last_name text,p_student_phone text,p_start_at timestamptz,p_end_at timestamptz,p_created_by uuid,
 p_student_email text DEFAULT NULL,p_curriculum text DEFAULT NULL,p_year_level integer DEFAULT NULL,p_subject_ids uuid[] DEFAULT NULL,
 p_skip_parent_details boolean DEFAULT true,p_parent_first_name text DEFAULT NULL,p_parent_last_name text DEFAULT NULL,
 p_parent_email text DEFAULT NULL,p_parent_phone text DEFAULT NULL,p_staff_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
#variable_conflict use_variable
DECLARE student_id uuid; session_id uuid; actor uuid; family jsonb:='[]';
BEGIN
 IF NOT public.is_adminstaff_active() OR p_created_by IS DISTINCT FROM (SELECT auth.uid()) THEN
  RAISE EXCEPTION 'Active AdminStaff access required' USING ERRCODE='42501'; END IF;
 actor:=public.current_staff_id();
 IF NOT p_skip_parent_details THEN family:=jsonb_build_array(jsonb_build_object('first_name',p_parent_first_name,
  'last_name',p_parent_last_name,'email',p_parent_email,'phone',p_parent_phone)); END IF;
 student_id:=public.create_admin_student_intake(jsonb_build_object('first_name',p_student_first_name,'last_name',p_student_last_name,
  'phone',p_student_phone,'email',p_student_email,'curriculum',p_curriculum,'year_level',p_year_level,'status','TRIAL'),family,COALESCE(p_subject_ids,'{}'));
 session_id:=public.create_booking_session('TRIAL_SESSION',student_id,p_start_at,p_end_at,NULL,p_staff_id,NULL,p_created_by,true);
 INSERT INTO public.sessions_parents(session_id,parent_id,created_by)
 SELECT session_id,link.parent_id,actor FROM public.parents_students link WHERE link.student_id=student_id ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('session_id',session_id,'student_id',student_id,
  'staff_assigned',EXISTS(SELECT 1 FROM public.sessions_staff WHERE sessions_staff.session_id=session_id AND NOT planned_absence),
  'parent_linked',EXISTS(SELECT 1 FROM public.parents_students link WHERE link.student_id=student_id));
END;
$$;
REVOKE ALL ON FUNCTION public.create_admin_trial_booking(text,text,text,timestamptz,timestamptz,uuid,text,text,integer,uuid[],boolean,text,text,text,text,uuid)
FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_admin_trial_booking(text,text,text,timestamptz,timestamptz,uuid,text,text,integer,uuid[],boolean,text,text,text,text,uuid)
TO authenticated;

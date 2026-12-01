-- A retry of one admin intake must not create another family after response loss.
ALTER FUNCTION public.create_admin_student_intake(jsonb,jsonb,uuid[]) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.create_admin_student_intake(jsonb,jsonb,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.create_admin_student_intake(p_student jsonb,p_parents jsonb DEFAULT '[]'::jsonb,p_subject_ids uuid[] DEFAULT '{}'::uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE request_id uuid:=COALESCE((p_student->>'id')::uuid,gen_random_uuid()); existing public.students;
BEGIN
 IF NOT public.is_adminstaff_active() THEN RAISE EXCEPTION 'Active AdminStaff access required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-student-intake:' || request_id::text,0));
 SELECT * INTO existing FROM public.students WHERE id=request_id;
 IF FOUND THEN
  IF existing.deleted_at IS NULL AND existing.created_by=public.current_staff_id()
   AND existing.registration_contact_details<>'{}'::jsonb THEN RETURN request_id; END IF;
  RAISE EXCEPTION 'This intake request cannot be resumed';
 END IF;
 RETURN private.create_admin_student_intake(p_student || jsonb_build_object('id',request_id),p_parents,p_subject_ids);
END;
$$;
REVOKE ALL ON FUNCTION public.create_admin_student_intake(jsonb,jsonb,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_admin_student_intake(jsonb,jsonb,uuid[]) TO authenticated;

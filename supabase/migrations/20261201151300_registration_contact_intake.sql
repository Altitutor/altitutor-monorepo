-- Registration retains contact submissions independently of messaging ownership.
CREATE FUNCTION private.registration_profile_phone(p_student_id uuid, p_phone text, p_role text, p_entity_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE normalized text := public.standardize_phone_e164(NULLIF(btrim(p_phone),'')); existing public.contacts; alert jsonb;
BEGIN
  IF normalized IS NULL THEN RETURN NULL; END IF;
  IF NOT public.validate_phone_e164(normalized) THEN RAISE EXCEPTION 'Enter a valid phone number'; END IF;
  INSERT INTO public.contacts(phone_e164,contact_type) VALUES(normalized,'LEAD') ON CONFLICT(phone_e164) DO NOTHING;
  SELECT * INTO existing FROM public.contacts WHERE phone_e164=normalized FOR UPDATE;
  IF existing.retired_at IS NOT NULL OR existing.staff_id IS NOT NULL
    OR (existing.student_id IS NOT NULL AND (p_role<>'Student' OR existing.student_id IS DISTINCT FROM p_entity_id))
    OR (existing.parent_id IS NOT NULL AND (p_role<>'Parent' OR existing.parent_id IS DISTINCT FROM p_entity_id)) THEN
    alert := jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object(
      'type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',
        p_role || ' phone supplied at registration: ' || p_phone || '. Existing contact ownership retained; review shared contact details.')))));
    INSERT INTO public.notes(target_type,target_id,note,is_alert,created_by)
    SELECT 'students',p_student_id,alert,true,NULL WHERE NOT EXISTS (
      SELECT 1 FROM public.notes WHERE target_type='students' AND target_id=p_student_id AND note=alert AND is_alert);
    RETURN NULL;
  END IF;
  RETURN normalized;
END;
$$;
REVOKE ALL ON FUNCTION private.registration_profile_phone(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE definition text; patched text;
BEGIN
 SELECT pg_get_functiondef('public.complete_student_registration_public(text,text,text,text,text,text,text,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,jsonb,uuid[])'::regprocedure) INTO definition;
 definition:=replace(definition,'  v_student RECORD;','  v_student RECORD;
  v_saved_phone text;
  v_phone text;
  v_submitted_parents jsonb := ''[]''::jsonb;');
 patched:=replace(definition,'  UPDATE public.students
  SET', $patch$
  -- Lock all phone rows in stable order before assigning either family role.
  FOR v_phone IN SELECT DISTINCT public.standardize_phone_e164(value) FROM (
    SELECT p_student_phone AS value UNION ALL SELECT parent->>'phone' FROM jsonb_array_elements(p_parents) parent
  ) supplied WHERE NULLIF(btrim(value),'') IS NOT NULL ORDER BY 1 LOOP
    IF NOT public.validate_phone_e164(v_phone) THEN RAISE EXCEPTION 'Enter a valid phone number'; END IF;
    INSERT INTO public.contacts(phone_e164,contact_type) VALUES(v_phone,'LEAD') ON CONFLICT(phone_e164) DO NOTHING;
    PERFORM 1 FROM public.contacts WHERE phone_e164=v_phone FOR UPDATE;
  END LOOP;
  v_saved_phone:=private.registration_profile_phone(v_student.id,p_student_phone,'Student',v_student.id);
  IF v_saved_phone IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_parents) parent WHERE public.standardize_phone_e164(parent->>'phone')=v_saved_phone
  ) AND NOT EXISTS(SELECT 1 FROM public.contacts WHERE phone_e164=v_saved_phone AND student_id=v_student.id) THEN
    -- Parent retains a new shared family number. Raw submission remains below.
    INSERT INTO public.notes(target_type,target_id,note,is_alert,created_by)
    SELECT 'students',v_student.id,jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object(
      'type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',
        'Student phone supplied at registration: ' || p_student_phone || '. Shared family number retained on the Parent; please review.'))))),true,NULL
    WHERE NOT EXISTS(SELECT 1 FROM public.notes WHERE target_type='students' AND target_id=v_student.id AND is_alert
      AND public.extract_text_from_prosemirror_json(note)='Student phone supplied at registration: ' || p_student_phone || '. Shared family number retained on the Parent; please review.');
    v_saved_phone:=NULL;
  END IF;
  UPDATE public.students
  SET$patch$);
 IF patched=definition THEN RAISE EXCEPTION 'Expected registration student update'; END IF;
 definition:=replace(patched,'phone = p_student_phone,','phone = v_saved_phone,
    registration_contact_details = jsonb_build_object(''student_phone'',p_student_phone,''parents'',p_parents),');
 patched:=replace(definition, $old$    WHERE LOWER(email) = LOWER(v_parent->>'email')
    LIMIT 1;$old$, $new$    WHERE (id::text = v_parent->>'id' OR (NULLIF(v_parent->>'id','') IS NULL
        AND lower(email)=lower(v_parent->>'email')
        AND first_name=v_parent->>'first_name' AND last_name=v_parent->>'last_name')) AND deleted_at IS NULL
      AND EXISTS(SELECT 1 FROM public.parents_students link WHERE link.parent_id=parents.id AND link.student_id=v_student.id)
    LIMIT 1;$new$);
 IF patched=definition THEN RAISE EXCEPTION 'Expected registration parent lookup'; END IF;
 definition:=replace(patched, $old$        v_parent->>'phone'
$old$, $new$        private.registration_profile_phone(v_student.id,v_parent->>'phone','Parent',NULL)
$new$);
 definition:=replace(definition, $old$phone = COALESCE(NULLIF(v_parent->>'phone', ''), phone)$old$,
 $new$phone = COALESCE(private.registration_profile_phone(v_student.id,v_parent->>'phone','Parent',v_parent_id), phone)$new$);
 definition:=replace(definition, '    ON CONFLICT (parent_id, student_id) DO NOTHING;',
   '    ON CONFLICT (parent_id, student_id) DO NOTHING;
    v_submitted_parents := v_submitted_parents || jsonb_build_array(v_parent || jsonb_build_object(''id'',v_parent_id));');
 definition:=replace(definition, '  DELETE FROM public.students_subjects WHERE student_id = v_student.id;',
   '  UPDATE public.students SET registration_contact_details=jsonb_set(registration_contact_details,''{parents}'',v_submitted_parents) WHERE id=v_student.id;
  DELETE FROM public.students_subjects WHERE student_id = v_student.id;');
 EXECUTE definition;
END;
$migration$;

-- Only the registration service may inspect login eligibility, using a valid
-- Student-scoped bearer link. It never returns the owner of an occupied login.
CREATE FUNCTION public.check_registration_login_email(p_student_id uuid,p_email text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM auth.users account WHERE lower(account.email)=lower(btrim(p_email))
   AND NOT EXISTS(SELECT 1 FROM public.students st WHERE st.id=p_student_id AND st.user_id=account.id AND st.deleted_at IS NULL));
$$;
REVOKE ALL ON FUNCTION public.check_registration_login_email(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.check_registration_login_email(uuid,text) TO service_role;

-- A server-authorized registration can use a distinct login email, while the
-- submitted family address remains a communication detail on the Student.
DO $migration$
DECLARE definition text; patched text;
BEGIN
 SELECT pg_get_functiondef('public.link_precreated_user()'::regprocedure) INTO definition;
 patched:=replace(definition,'AND LOWER(st.email) = LOWER(NEW.email);',
  'AND LOWER(st.email) = LOWER(COALESCE(NEW.raw_app_meta_data->>''registration_contact_email'',NEW.email));');
 IF patched=definition THEN RAISE EXCEPTION 'Expected trusted registration linking'; END IF;
 -- Public intake records must not be opportunistically linked by typed email.
 -- Invitation and trusted registration branches above still select exact IDs.
 patched:=replace(patched,'WHERE st.user_id IS NULL AND st.deleted_at IS NULL
      AND st.email IS NOT NULL',
  'WHERE st.user_id IS NULL AND st.deleted_at IS NULL
      AND st.registration_contact_details = ''{}''::jsonb
      AND (SELECT count(*) FROM public.students candidate WHERE candidate.deleted_at IS NULL AND lower(candidate.email)=lower(NEW.email))=1
      AND st.email IS NOT NULL');
 EXECUTE patched;
END;
$migration$;

-- Public bookings accept shared family phones while canonical contact ownership
-- remains unique. Preserve omitted submitted numbers in an alert on the student.
-- System-generated notes have no staff author; do not attribute them to a tutor.
ALTER TABLE public.notes ALTER COLUMN created_by DROP NOT NULL;
-- Raw submitted contact details are distinct from canonical messaging ownership.
ALTER TABLE public.students ADD COLUMN registration_contact_details jsonb NOT NULL DEFAULT '{}'::jsonb;


CREATE OR REPLACE FUNCTION public.create_public_trial_booking(
  p_student_first_name TEXT,
  p_student_last_name TEXT,
  p_student_email TEXT,
  p_student_phone TEXT,
  p_curriculum TEXT,
  p_start_at TIMESTAMPTZ,
  p_end_at TIMESTAMPTZ,
  p_session_type TEXT DEFAULT 'TRIAL_SESSION',
  p_year_level INTEGER DEFAULT NULL,
  p_subject_ids UUID[] DEFAULT NULL,
  p_parent_first_name TEXT DEFAULT NULL,
  p_parent_last_name TEXT DEFAULT NULL,
  p_parent_email TEXT DEFAULT NULL,
  p_parent_phone TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_student_id UUID;
  v_existing_parent_id UUID;
  v_parent_id UUID;
  v_student_id UUID;
  v_session_id UUID;
  v_subject_id UUID;
  v_result JSONB;
  v_student_phone TEXT := public.standardize_phone_e164(p_student_phone);
  v_parent_phone TEXT := public.standardize_phone_e164(p_parent_phone);
  v_phone TEXT;
  v_conflicting_phones TEXT[] := ARRAY[]::TEXT[];
  v_phone_alerts TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_session_type NOT IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW') THEN
    RAISE EXCEPTION 'INVALID_SESSION_TYPE: Session type must be TRIAL_SESSION or SUBSIDY_INTERVIEW'
      USING ERRCODE = 'P0001';
  END IF;

  -- A matching address is a review hint, never proof of a person's identity.
  IF EXISTS (SELECT 1 FROM public.students WHERE deleted_at IS NULL AND lower(email)=lower(p_student_email))
    OR EXISTS (SELECT 1 FROM public.parents WHERE deleted_at IS NULL AND lower(email)=lower(p_student_email))
    OR EXISTS (SELECT 1 FROM public.staff WHERE deleted_at IS NULL AND lower(email)=lower(p_student_email)) THEN
    v_phone_alerts := array_append(v_phone_alerts, 'Shared student email supplied at booking. Possible existing person; review before linking or merging.');
  END IF;
  IF p_parent_email IS NOT NULL AND (EXISTS (
    SELECT 1 FROM public.parents WHERE deleted_at IS NULL AND lower(email)=lower(p_parent_email)
  ) OR EXISTS (SELECT 1 FROM public.students WHERE deleted_at IS NULL AND lower(email)=lower(p_parent_email))
    OR EXISTS (SELECT 1 FROM public.staff WHERE deleted_at IS NULL AND lower(email)=lower(p_parent_email))) THEN
    v_phone_alerts := array_append(v_phone_alerts, 'Shared parent email supplied at booking. A separate parent record was captured; review before linking or merging.');
  END IF;

  -- Claim unowned numbers in a stable order before creating profiles. The unique
  -- contact row and its lock serialize concurrent claims, including other
  -- profile writes, without weakening the global phone ownership triggers.
  FOR v_phone IN
    SELECT DISTINCT phone
    FROM unnest(ARRAY[
      v_student_phone,
      CASE WHEN p_parent_email IS NOT NULL AND v_existing_parent_id IS NULL
        THEN v_parent_phone END
    ]) AS submitted(phone)
    WHERE phone IS NOT NULL
    ORDER BY phone
  LOOP
    IF NOT public.validate_phone_e164(v_phone) THEN
      RAISE EXCEPTION 'Invalid phone number format. Expected E.164 format (e.g., +61412345678), got: %', v_phone;
    END IF;

    INSERT INTO public.contacts(phone_e164, contact_type)
    VALUES (v_phone, 'LEAD')
    ON CONFLICT (phone_e164) DO NOTHING;

    PERFORM 1 FROM public.contacts WHERE phone_e164 = v_phone FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM public.contacts WHERE phone_e164 = v_phone
        AND (student_id IS NOT NULL OR parent_id IS NOT NULL OR staff_id IS NOT NULL)
    ) THEN
      v_conflicting_phones := array_append(v_conflicting_phones, v_phone);
    END IF;
  END LOOP;

  IF p_parent_email IS NOT NULL THEN
    IF v_existing_parent_id IS NOT NULL THEN
      v_parent_id := v_existing_parent_id;
      -- Reusing a parent must not overwrite their current contact details.
      IF v_parent_phone IS NOT NULL AND v_parent_phone IS DISTINCT FROM
        (SELECT phone FROM public.parents WHERE id = v_parent_id)
      THEN
        v_phone_alerts := array_append(v_phone_alerts, format(
          'Parent phone supplied at booking: %s. Not saved to the parent profile because the existing parent contact details were retained. Please review.',
          p_parent_phone
        ));
      END IF;
    ELSE
      IF v_parent_phone = ANY(v_conflicting_phones) THEN
        v_phone_alerts := array_append(v_phone_alerts, format(
          'Parent phone supplied at booking: %s (normalized: %s). Not saved to the parent profile because the number is already associated with an existing contact. Please review.',
          p_parent_phone, v_parent_phone
        ));
        v_parent_phone := NULL;
      END IF;
      INSERT INTO parents (id, first_name, last_name, email, phone)
      VALUES (
        gen_random_uuid(),
        p_parent_first_name,
        p_parent_last_name,
        p_parent_email,
        v_parent_phone
      )
      RETURNING id INTO v_parent_id;
    END IF;
  END IF;

  -- A new parent's number takes precedence when the same number was entered
  -- for both roles. An existing parent's ownership was detected above already.
  IF v_student_phone = ANY(v_conflicting_phones) OR (
    v_existing_parent_id IS NULL AND v_parent_id IS NOT NULL
    AND v_student_phone = v_parent_phone
  ) THEN
    v_phone_alerts := array_append(v_phone_alerts, format(
      'Student phone supplied at booking: %s (normalized: %s). Not saved to the student profile because the number is already associated with an existing contact. Please review.',
      p_student_phone, v_student_phone
    ));
    v_student_phone := NULL;
  END IF;

  INSERT INTO students (
    id,
    first_name,
    last_name,
    email,
    phone,
    curriculum,
    year_level,
    status,
    user_id
  ) VALUES (
    gen_random_uuid(),
    p_student_first_name,
    p_student_last_name,
    p_student_email,
    v_student_phone,
    p_curriculum,
    p_year_level,
    'TRIAL',
    NULL
  )
  RETURNING id INTO v_student_id;

  IF v_parent_id IS NOT NULL THEN
    INSERT INTO parents_students (parent_id, student_id)
    VALUES (v_parent_id, v_student_id)
    ON CONFLICT (parent_id, student_id) DO NOTHING;
  END IF;

  UPDATE public.students SET registration_contact_details = jsonb_build_object(
    'student_phone', p_student_phone,
    'parents', CASE WHEN v_parent_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
      'id',v_parent_id,'first_name',p_parent_first_name,'last_name',p_parent_last_name,
      'email',p_parent_email,'phone',p_parent_phone)) END
  ) WHERE id=v_student_id;

  IF p_subject_ids IS NOT NULL AND array_length(p_subject_ids, 1) > 0 THEN
    FOREACH v_subject_id IN ARRAY p_subject_ids
    LOOP
      INSERT INTO students_subjects (student_id, subject_id, created_by)
      VALUES (v_student_id, v_subject_id, NULL)
      ON CONFLICT (student_id, subject_id) DO NOTHING;
    END LOOP;
  END IF;

  v_session_id := create_booking_session(
    p_session_type := p_session_type::session_type,
    p_student_id := v_student_id,
    p_start_at := p_start_at,
    p_end_at := p_end_at,
    p_subject_id := NULL,
    p_staff_id := NULL,
    p_reservation_id := NULL,
    p_created_by := NULL
  );

  IF p_session_type = 'TRIAL_SESSION' AND v_parent_id IS NOT NULL THEN
    INSERT INTO sessions_parents (session_id, parent_id, created_by)
    VALUES (v_session_id, v_parent_id, NULL)
    ON CONFLICT (session_id, parent_id) DO NOTHING;
  END IF;

  IF cardinality(v_phone_alerts) > 0 THEN
    INSERT INTO public.notes(target_type, target_id, note, is_alert, created_by)
    VALUES (
      'students', v_student_id,
      jsonb_build_object('type', 'doc', 'content', (
        SELECT jsonb_agg(jsonb_build_object(
          'type', 'paragraph', 'content', jsonb_build_array(
            jsonb_build_object('type', 'text', 'text', alert_text)
          )
        ) ORDER BY position)
        FROM unnest(array_prepend(
          'Contact details automatically recorded during public booking.', v_phone_alerts
        )) WITH ORDINALITY AS alerts(alert_text, position)
      )),
      true, NULL
    );
  END IF;

  v_result := jsonb_build_object(
    'session_id', v_session_id,
    'student_id', v_student_id,
    'parent_linked', v_parent_id IS NOT NULL
  );

  RETURN v_result;
END;
$$;

-- Keep this privileged creation path service-only, behind the HTTP endpoint.
REVOKE ALL ON FUNCTION public.create_public_trial_booking(
  TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, UUID[], TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_public_trial_booking(
  TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, UUID[], TEXT, TEXT, TEXT, TEXT
) TO service_role;

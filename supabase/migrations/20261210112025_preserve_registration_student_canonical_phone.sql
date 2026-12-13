-- Shared-contact intake records the submitted number for review. If that
-- number cannot be assigned, keep the student's existing messaging contact.
DO $migration$
DECLARE
  definition text;
  updated_definition text;
BEGIN
  SELECT pg_get_functiondef(
    'public.complete_student_registration_public(text,text,text,text,text,text,text,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,jsonb,uuid[])'::regprocedure
  ) INTO definition;

  updated_definition := replace(
    definition,
    'phone = v_saved_phone,',
    $phone$phone = CASE
      WHEN NULLIF(btrim(p_student_phone), '') IS NOT NULL THEN COALESCE(v_saved_phone, phone)
      ELSE v_saved_phone
    END,$phone$
  );
  IF updated_definition = definition THEN
    RAISE EXCEPTION 'Expected the shared-contact registration student update';
  END IF;
  EXECUTE updated_definition;
END;
$migration$;

-- Historical self-links must be rejected before an identical retry can return
-- pending billing adjustments for immediate processing.
DO $migration$
DECLARE
  definition text;
  checked_definition text;
  updated_definition text;
BEGIN
  SELECT pg_get_functiondef(
    'public.save_student_absence_decisions(jsonb,uuid,text,text)'::regprocedure
  ) INTO definition;

  checked_definition := replace(
    definition,
    '    SELECT * INTO old_replacement',
    $guard$    IF target_session_id = original.session_id THEN
      RAISE EXCEPTION 'Choose a different replacement session' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO old_replacement$guard$
  );
  updated_definition := replace(
    checked_definition,
    'IF NOT FOUND OR target_session.id = source_session.id THEN',
    'IF NOT FOUND THEN'
  );
  IF checked_definition = definition OR updated_definition = checked_definition THEN
    RAISE EXCEPTION 'Expected the current absence decision checks';
  END IF;
  EXECUTE updated_definition;
END;
$migration$;

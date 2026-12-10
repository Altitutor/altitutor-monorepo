-- Invoice issuers hold this claim until the session line is durable or the
-- provider outcome is settled. An absence must not change the obligation in
-- that interval, when there is no invoice line for the credit worker to find.
CREATE FUNCTION private.guard_absence_during_invoice_issuance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.invoice_session_reservations reservation
    WHERE reservation.sessions_students_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'An invoice is being issued for this session. Retry the absence change after billing settles.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_absence_during_invoice_issuance() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER guard_absence_during_invoice_issuance
BEFORE UPDATE OF planned_absence, is_credited, is_rescheduled, rescheduled_sessions_students_id, absence_billing_treatment
ON public.sessions_students
FOR EACH ROW
WHEN (
  (OLD.planned_absence, OLD.is_credited, OLD.is_rescheduled, OLD.rescheduled_sessions_students_id, OLD.absence_billing_treatment)
  IS DISTINCT FROM
  (NEW.planned_absence, NEW.is_credited, NEW.is_rescheduled, NEW.rescheduled_sessions_students_id, NEW.absence_billing_treatment)
)
EXECUTE FUNCTION private.guard_absence_during_invoice_issuance();

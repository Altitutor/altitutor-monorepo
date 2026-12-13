-- Admin-web cancels scheduled messages as an authenticated user. Canceling a
-- pending schedule requires no automation destination recovery or ledger lock.
DROP TRIGGER track_automation_destination_failure ON public.messages;
CREATE TRIGGER track_automation_destination_failure
AFTER UPDATE OF status, error_code, message_sid ON public.messages
FOR EACH ROW
WHEN (NOT (OLD.status = 'SCHEDULED' AND NEW.status = 'CANCELED'))
EXECUTE FUNCTION private.track_automation_destination_failure();

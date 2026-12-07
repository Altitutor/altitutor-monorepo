ALTER TABLE public.automation_message_deliveries
  DROP CONSTRAINT automation_message_deliveries_status_check,
  ADD CONSTRAINT automation_message_deliveries_status_check CHECK (
    status IN ('PROCESSING', 'QUEUED', 'FAILED', 'SKIPPED', 'SENT', 'DELIVERED', 'UNDELIVERED', 'DELIVERY_FAILED')
  );

-- A synchronous provider response can land before the processor records QUEUED.
CREATE FUNCTION private.resolve_automation_delivery_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  message_status text;
BEGIN
  IF NEW.status = 'QUEUED' AND NOT NEW.terminal_failure THEN
    SELECT status::text INTO message_status FROM public.messages WHERE id = NEW.message_id;
    NEW.status := CASE message_status
      WHEN 'READ' THEN 'DELIVERED'
      WHEN 'FAILED' THEN 'DELIVERY_FAILED'
      WHEN 'SENT' THEN 'SENT'
      WHEN 'DELIVERED' THEN 'DELIVERED'
      WHEN 'UNDELIVERED' THEN 'UNDELIVERED'
      ELSE NEW.status
    END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.resolve_automation_delivery_outcome() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER resolve_automation_delivery_outcome
  BEFORE INSERT OR UPDATE OF status, message_id ON public.automation_message_deliveries
  FOR EACH ROW EXECUTE FUNCTION private.resolve_automation_delivery_outcome();

CREATE FUNCTION private.sync_automation_delivery_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.automation_message_deliveries
  SET status = CASE NEW.status
    WHEN 'READ' THEN 'DELIVERED'
    WHEN 'FAILED' THEN 'DELIVERY_FAILED'
    ELSE NEW.status::text
  END
  WHERE message_id = NEW.id AND NOT terminal_failure
    AND (
      status IN ('QUEUED', 'SENT', 'DELIVERED', 'UNDELIVERED', 'DELIVERY_FAILED')
      OR (status = 'PROCESSING' AND NEW.status <> 'FAILED')
    );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_automation_delivery_outcome() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER sync_automation_delivery_outcome
  AFTER UPDATE OF status ON public.messages
  FOR EACH ROW WHEN (
    OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('SENT', 'DELIVERED', 'READ', 'UNDELIVERED', 'FAILED')
  )
  EXECUTE FUNCTION private.sync_automation_delivery_outcome();

UPDATE public.automation_message_deliveries AS d
SET status = 'QUEUED'
FROM public.messages AS m
WHERE d.message_id = m.id AND d.status = 'QUEUED' AND NOT d.terminal_failure
  AND m.status IN ('SENT', 'DELIVERED', 'READ', 'UNDELIVERED', 'FAILED');

-- Keep the scheduler credential stable across deployments and limit its use
-- to scheduled texts. CI configures the Edge runtime before switching cron.
SELECT vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'scheduled_text_dispatch_secret',
  'Scoped authentication for scheduled admin texts'
)
WHERE NOT EXISTS (
  SELECT 1 FROM vault.secrets WHERE name = 'scheduled_text_dispatch_secret'
);

CREATE TABLE private.scheduled_text_dispatch_requests (
  request_id bigint PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.scheduled_text_dispatch_requests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.dispatch_scheduled_admin_texts() RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  endpoint text;
  dispatch_secret text;
  failures jsonb;
BEGIN
  -- pg_net reports outcomes asynchronously. Keep request IDs so a successful
  -- enqueue cannot hide a rejected or timed-out dispatch.
  WITH completed AS (
    DELETE FROM private.scheduled_text_dispatch_requests AS request
    WHERE request.requested_at < now() - interval '5 minutes'
       OR EXISTS (SELECT 1 FROM net._http_response AS response WHERE response.id = request.request_id)
    RETURNING request_id
  )
  SELECT jsonb_object_agg(outcome, failures_by_outcome) INTO failures
  FROM (
    SELECT CASE WHEN response.timed_out THEN 'timeout'
             ELSE coalesce(response.status_code::text, 'no_response') END AS outcome,
           count(*) AS failures_by_outcome
    FROM completed
    LEFT JOIN net._http_response AS response ON response.id = completed.request_id
    WHERE response.status_code IS NULL OR response.status_code NOT BETWEEN 200 AND 299
       OR response.timed_out
    GROUP BY 1
  ) AS unsuccessful;
  IF failures IS NOT NULL THEN
    RAISE WARNING 'Scheduled admin text dispatch failed (outcome counts): %', failures;
  END IF;

  UPDATE public.messages AS m
  SET status = 'AMBIGUOUS', error_message = 'The scheduled send outcome could not be confirmed.'
  WHERE m.scheduled_at IS NOT NULL AND m.status = 'SENDING'
    AND m.sent_at IS NULL AND m.status_updated_at < now() - interval '15 minutes'
    AND NOT EXISTS (SELECT 1 FROM public.imessage_commands c WHERE c.message_id = m.id);

  endpoint := public.get_supabase_url();
  SELECT decrypted_secret INTO dispatch_secret
  FROM vault.decrypted_secrets WHERE name = 'scheduled_text_dispatch_secret';
  IF nullif(endpoint, '') IS NULL OR nullif(dispatch_secret, '') IS NULL THEN
    RAISE EXCEPTION 'Scheduled admin text dispatch URL or credential is missing';
  END IF;

  INSERT INTO private.scheduled_text_dispatch_requests (request_id)
  SELECT net.http_post(
    url := endpoint || '/functions/v1/send-message',
    headers := jsonb_build_object(
      'x-scheduled-text-dispatch', dispatch_secret,
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object('messageId', due.id),
    timeout_milliseconds := 60000
  )
  FROM (
    SELECT id FROM public.messages
    WHERE status = 'SCHEDULED' AND scheduled_at <= now()
    ORDER BY scheduled_at, id
    LIMIT 50
  ) AS due;
END;
$$;
REVOKE ALL ON FUNCTION private.dispatch_scheduled_admin_texts() FROM PUBLIC, anon, authenticated, service_role;

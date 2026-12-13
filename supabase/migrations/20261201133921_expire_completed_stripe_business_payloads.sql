SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION private.expire_completed_webhook_payloads()
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '1s'
AS $function$
  -- Preserve the receipt-only cohort and its existing write cap. Business
  -- receipts can use remaining slots only with an explicit completion timestamp
  -- that still matches the clean acknowledgement.
  WITH receipt_batch AS (
    SELECT id
    FROM public.stripe_webhook_events
    WHERE processed
      AND processed_at IS NOT NULL
      AND error_message IS NULL
      AND event_type IN (
        'charge.succeeded',
        'invoice.payment_succeeded',
        'invoice_payment.paid',
        'invoiceitem.created',
        'payment_intent.created',
        'setup_intent.created'
      )
      AND event_data <> '{}'::jsonb
      AND processed_at < now() - interval '90 days'
    ORDER BY processed_at, id
    LIMIT 1000
    FOR UPDATE SKIP LOCKED
  ),
  business_batch AS (
    SELECT id
    FROM public.stripe_webhook_events
    WHERE business_completed_at IS NOT NULL
      AND processed
      AND processed_at = business_completed_at
      AND error_message IS NULL
      AND event_data <> '{}'::jsonb
      AND business_completed_at < now() - interval '90 days'
      AND id NOT IN (SELECT id FROM receipt_batch)
    ORDER BY business_completed_at, id
    LIMIT (1000 - (SELECT count(*) FROM receipt_batch))
    FOR UPDATE SKIP LOCKED
  ),
  batch AS (
    SELECT id FROM receipt_batch
    UNION ALL
    SELECT id FROM business_batch
  )
  UPDATE public.stripe_webhook_events AS event
  SET event_data = '{}'::jsonb
  FROM batch
  WHERE event.id = batch.id;

  WITH batch AS (
    SELECT id
    FROM public.imessage_events
    WHERE processed_at IS NOT NULL
      AND processing_error IS NULL
      AND payload <> '{}'::jsonb
      AND processed_at < now() - interval '90 days'
    ORDER BY processed_at, id
    LIMIT 1000
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.imessage_events AS event
  SET payload = '{}'::jsonb
  FROM batch
  WHERE event.id = batch.id;
$function$;

REVOKE ALL ON FUNCTION private.expire_completed_webhook_payloads()
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON COLUMN public.stripe_webhook_events.event_data IS
  'Raw Stripe webhook payload. An empty JSON object marks an expired body with audited receipt-only or confirmed business completion evidence; the event ID and processing outcome are retained.';

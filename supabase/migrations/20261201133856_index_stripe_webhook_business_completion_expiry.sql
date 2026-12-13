-- Build separately from the column and function changes to release the writer
-- lock before enabling the newly eligible cohort.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '8s';

CREATE INDEX stripe_webhook_events_business_payload_expiry_idx
  ON public.stripe_webhook_events (business_completed_at, id)
  WHERE business_completed_at IS NOT NULL
    AND processed
    AND processed_at = business_completed_at
    AND error_message IS NULL
    AND event_data <> '{}'::jsonb;

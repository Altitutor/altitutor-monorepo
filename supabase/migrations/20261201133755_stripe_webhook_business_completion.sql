SET LOCAL lock_timeout = '2s';

-- A nullable column with no default adds no proof to existing receipts and
-- avoids rewriting the write-active event table.
ALTER TABLE public.stripe_webhook_events
  ADD COLUMN business_completed_at timestamptz;

COMMENT ON COLUMN public.stripe_webhook_events.business_completed_at IS
  'Explicit confirmation from an audited Stripe handler on its original attempt. NULL indicates completion is unproven or was ambiguous.';

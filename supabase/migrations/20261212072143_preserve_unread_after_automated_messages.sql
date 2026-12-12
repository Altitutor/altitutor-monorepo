CREATE OR REPLACE FUNCTION private.sync_reply_read_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_contact_id uuid;
  v_conversation_id uuid;
BEGIN
  IF NEW.direction <> 'OUTBOUND' OR NEW.is_reaction OR NEW.is_historical_import
    OR NEW.created_by_staff_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  END IF;

  IF NEW.status IN ('FAILED', 'UNDELIVERED') THEN
    DELETE FROM public.conversation_reads WHERE auto_read_message_id = NEW.id;
    RETURN NEW;
  END IF;
  IF NEW.status NOT IN ('SENT', 'DELIVERED', 'READ') THEN RETURN NEW; END IF;

  -- A retry records the approving staff member. The original needs evidence of
  -- human authorship, including a direct Messages.app send without a connector command.
  -- Before the July 17, 2026 durable connector deployment (run 29566750902),
  -- automated iMessage sends could also have a provider GUID without a command.
  IF EXISTS (
    WITH RECURSIVE attempts(id, resent_from_message_id, is_human_authored, is_announcement) AS (
      SELECT NEW.id, NEW.resent_from_message_id, true, NEW.is_announcement
      UNION
      SELECT m.id, m.resent_from_message_id,
        m.created_by_staff_id IS NOT NULL OR (
          m.created_at >= TIMESTAMPTZ '2026-07-18 00:00:00+00'
          AND m.imessage_guid IS NOT NULL AND m.imessage_temp_guid IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.imessage_commands c
            WHERE c.message_id = m.id AND c.command_type = 'send_message'
          )
        ),
        m.is_announcement
      FROM attempts a
      JOIN public.messages m ON m.id = a.resent_from_message_id
    )
    SELECT 1 FROM attempts a
    WHERE NOT a.is_human_authored OR a.is_announcement
      OR EXISTS (SELECT 1 FROM public.automation_message_deliveries d WHERE d.message_id = a.id)
      OR EXISTS (SELECT 1 FROM public.automation_message_recovery_attempts r WHERE r.message_id = a.id)
  ) THEN RETURN NEW; END IF;

  SELECT contact_id INTO v_contact_id
  FROM public.conversations WHERE id = NEW.conversation_id;

  -- Match the contact-wide manual read action, including replies from another
  -- owned number. Groups have no contact and only clear their own thread.
  FOR v_conversation_id IN
    SELECT c.id FROM public.conversations c
    WHERE c.status IN ('OPEN', 'SNOOZED')
      AND (c.id = NEW.conversation_id OR (v_contact_id IS NOT NULL AND c.contact_id = v_contact_id))
    ORDER BY c.id
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_conversation_id::text, 0));
    -- A reply cannot acknowledge an inbound message that arrived after it was queued.
    IF EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.conversation_id = v_conversation_id AND m.direction = 'INBOUND'
        AND NOT m.is_historical_import AND NOT m.is_reaction
        AND m.created_at > NEW.created_at
    ) THEN CONTINUE; END IF;

    INSERT INTO public.conversation_reads AS existing (
      conversation_id, staff_id, last_read_message_id, last_read_at, auto_read_message_id
    ) VALUES (
      v_conversation_id, NEW.created_by_staff_id, NEW.id, NEW.created_at, NEW.id
    )
    ON CONFLICT (conversation_id, staff_id) DO UPDATE SET
      last_read_message_id = EXCLUDED.last_read_message_id,
      last_read_at = EXCLUDED.last_read_at,
      auto_read_message_id = EXCLUDED.auto_read_message_id
    WHERE existing.auto_read_message_id IS NOT NULL
      AND existing.last_read_at <= EXCLUDED.last_read_at;
  END LOOP;
  RETURN NEW;
END;
$$;

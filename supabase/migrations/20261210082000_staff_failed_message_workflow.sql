ALTER TABLE public.messages
  ADD COLUMN hidden_from_thread_at timestamptz,
  ADD COLUMN hidden_from_thread_by uuid REFERENCES public.staff(id) ON DELETE RESTRICT,
  ADD COLUMN hidden_from_thread_historical_route_id uuid,
  ADD COLUMN staff_retry_provider text CHECK (staff_retry_provider IN ('IMESSAGE', 'TWILIO')),
  ADD COLUMN staff_retry_sender_address text,
  ADD COLUMN staff_sms_claimed_at timestamptz,
  ADD COLUMN twilio_reported_sender_address text,
  ADD COLUMN announcement_batch_id uuid,
  ADD CONSTRAINT messages_staff_retry_has_source CHECK ((staff_retry_provider IS NULL AND staff_retry_sender_address IS NULL)
    OR (staff_retry_provider IS NOT NULL AND staff_retry_sender_address IS NOT NULL
      AND (resent_from_message_id IS NOT NULL OR (is_announcement AND announcement_batch_id IS NOT NULL)))),
  ADD CONSTRAINT messages_thread_removal_has_actor CHECK ((hidden_from_thread_at IS NULL) = (hidden_from_thread_by IS NULL)),
  ADD CONSTRAINT messages_thread_removal_route_has_removal CHECK (hidden_from_thread_historical_route_id IS NULL OR hidden_from_thread_at IS NOT NULL);

CREATE INDEX messages_removed_historical_route ON public.messages(hidden_from_thread_historical_route_id)
WHERE hidden_from_thread_historical_route_id IS NOT NULL;

CREATE INDEX messages_visible_outbound_failures ON public.messages(conversation_id, id)
WHERE direction = 'OUTBOUND' AND status IN ('FAILED', 'UNDELIVERED')
  AND hidden_from_thread_at IS NULL AND NOT is_reaction;

-- A later successful attempt closes a failure even when it used another sender.
-- Follow existing resend links as well as links created by the current workflow.
CREATE FUNCTION private.message_retry_outcome(p_message_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE attempts(id, status, hidden_from_thread_at) AS (
    SELECT m.id, m.status, m.hidden_from_thread_at FROM public.messages m WHERE m.resent_from_message_id = p_message_id
    UNION
    SELECT m.id, m.status, m.hidden_from_thread_at FROM public.messages m JOIN attempts a ON m.resent_from_message_id = a.id
  ), ancestors(id, parent_id, status) AS (
    SELECT m.id, m.resent_from_message_id, m.status
    FROM public.messages source JOIN public.messages m ON m.id = source.resent_from_message_id
    WHERE source.id = p_message_id
    UNION
    SELECT m.id, m.resent_from_message_id, m.status FROM public.messages m JOIN ancestors a ON m.id = a.parent_id
  ), outcomes AS (
    SELECT a.* FROM attempts a
    WHERE a.status NOT IN ('SCHEDULED', 'CANCELED')
      AND (a.status NOT IN ('FAILED', 'UNDELIVERED') OR NOT EXISTS (
        SELECT 1 FROM public.messages next WHERE next.resent_from_message_id = a.id
          AND next.status NOT IN ('SCHEDULED', 'CANCELED')
      ))
  )
  SELECT CASE
    WHEN bool_or(status IN ('SENT', 'DELIVERED', 'READ'))
      OR EXISTS (SELECT 1 FROM ancestors a WHERE a.status IN ('SENT', 'DELIVERED', 'READ')) THEN 'sent'
    WHEN bool_or(status = 'AMBIGUOUS') THEN 'unconfirmed'
    WHEN bool_or(status IN ('QUEUED', 'SENDING')) THEN 'queued'
    WHEN bool_or(status IN ('FAILED', 'UNDELIVERED') AND hidden_from_thread_at IS NULL) THEN 'failed'
    WHEN bool_or(hidden_from_thread_at IS NOT NULL) THEN 'dismissed'
  END FROM outcomes;
$$;
REVOKE ALL ON FUNCTION private.message_retry_outcome(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_failed_inbox_conversations(
  p_owned_number_id uuid DEFAULT NULL,
  p_failed_sender_ids uuid[] DEFAULT NULL
) RETURNS SETOF public.conversations
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    WITH failed AS MATERIALIZED (
      SELECT DISTINCT c.id, c.contact_id
      FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.direction = 'OUTBOUND' AND m.status IN ('FAILED', 'UNDELIVERED')
        AND m.hidden_from_thread_at IS NULL AND NOT m.is_reaction
        AND c.status IN ('OPEN', 'SNOOZED')
        AND (p_owned_number_id IS NULL OR c.owned_number_id = p_owned_number_id)
        AND (p_failed_sender_ids IS NULL OR c.owned_number_id = ANY(p_failed_sender_ids))
        AND COALESCE(private.message_retry_outcome(m.id), 'failed') NOT IN ('sent', 'dismissed')
    )
    SELECT c.* FROM public.conversations c
    WHERE c.status IN ('OPEN', 'SNOOZED')
      AND (p_owned_number_id IS NULL OR c.owned_number_id = p_owned_number_id)
      AND (p_failed_sender_ids IS NULL OR c.owned_number_id = ANY(p_failed_sender_ids))
      AND (EXISTS (SELECT 1 FROM failed f WHERE f.contact_id = c.contact_id)
        OR (c.is_group_chat AND EXISTS (SELECT 1 FROM failed f WHERE f.id = c.id)));
END;
$$;
REVOKE ALL ON FUNCTION public.get_failed_inbox_conversations(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_failed_inbox_conversations(uuid, uuid[]) TO authenticated;

-- The bridge has one sending identity. A second configured iMessage number
-- does not prove that the connector can select it for this message.
CREATE FUNCTION private.owned_sender_address(sender public.owned_numbers) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN sender.sender_type = 'ALPHANUMERIC' THEN sender.alphanumeric_sender_id ELSE sender.phone_e164 END;
$$;
REVOKE ALL ON FUNCTION private.owned_sender_address(public.owned_numbers) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.staff_retry_route_problem(
  source public.messages, thread public.conversations, sender public.owned_numbers
) RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  recipient public.contacts;
  attachment_count integer;
  attachments_supported boolean;
  sender_address text := private.owned_sender_address(sender);
BEGIN
  IF sender.id IS NULL OR sender.provider NOT IN ('TWILIO', 'IMESSAGE') OR sender.provider IS NULL
    OR NULLIF(btrim(sender_address), '') IS NULL THEN
    RETURN 'This sender has no supported sending address.';
  END IF;
  IF sender.id = thread.owned_number_id AND (
    (source.from_number_e164 IS NOT NULL AND source.twilio_reported_sender_address IS NULL
      AND source.from_number_e164 IS DISTINCT FROM sender.phone_e164)
    OR (source.staff_retry_provider IS NOT NULL AND source.staff_retry_provider IS DISTINCT FROM sender.provider)
    OR (source.staff_retry_sender_address IS NOT NULL AND source.staff_retry_sender_address IS DISTINCT FROM sender_address)
    OR ((source.imessage_guid IS NOT NULL OR source.imessage_temp_guid IS NOT NULL OR source.provider_error_code IS NOT NULL) AND sender.provider <> 'IMESSAGE')
    OR ((source.message_sid IS NOT NULL OR source.error_code IS NOT NULL) AND sender.provider <> 'TWILIO')
  ) THEN
    RETURN 'The original sender route changed. Review the sender before retrying.';
  END IF;
  IF sender.provider = 'IMESSAGE' AND (sender.sender_type <> 'PHONE' OR EXISTS (
    SELECT 1 FROM public.owned_numbers other WHERE other.provider = 'IMESSAGE' AND other.id <> sender.id
  )) THEN
    RETURN 'The iMessage connector cannot verify this sender identity.';
  END IF;
  IF thread.is_group_chat THEN
    IF sender.provider <> 'IMESSAGE' OR sender.id <> thread.owned_number_id
      OR source.to_number_e164 IS DISTINCT FROM thread.group_chat_id THEN
      RETURN 'This sender cannot reach the original group.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.group_chat_participants p JOIN public.contacts c ON c.id = p.contact_id
      WHERE p.conversation_id = thread.id AND (c.retired_at IS NOT NULL OR c.is_opted_out)
    ) THEN RETURN 'A group participant has opted out or is no longer eligible.'; END IF;
  ELSE
    SELECT * INTO recipient FROM public.contacts WHERE id = thread.contact_id;
    IF recipient.id IS NULL OR recipient.retired_at IS NOT NULL THEN RETURN 'This recipient is no longer eligible.'; END IF;
    IF (recipient.student_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.students s WHERE s.id = recipient.student_id AND s.deleted_at IS NULL))
      OR (recipient.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.parents p WHERE p.id = recipient.parent_id AND p.deleted_at IS NULL))
      OR (recipient.staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = recipient.staff_id AND s.deleted_at IS NULL AND s.status = 'ACTIVE')) THEN
      RETURN 'This recipient is no longer eligible.';
    END IF;
    IF recipient.is_opted_out THEN RETURN 'This recipient has opted out of messages.'; END IF;
    IF NOT COALESCE((source.to_number_e164 = recipient.phone_e164 AND source.to_number_e164 ~ '^\+[1-9][0-9]{6,14}$')
      OR (sender.provider = 'IMESSAGE' AND lower(source.to_number_e164) = lower(recipient.email)
        AND source.to_number_e164 ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'), false) THEN
      RETURN 'The original destination is unavailable on this route. Review the recipient details.';
    END IF;
    IF sender.provider = 'TWILIO' AND (source.error_code = 21211 OR EXISTS (
        SELECT 1 FROM public.automation_destination_blocks b
        WHERE b.owned_number_id = sender.id AND b.destination = source.to_number_e164
      )) THEN RETURN 'The phone number was rejected or is invalid. Review the recipient details.'; END IF;
  END IF;

  SELECT count(*)::integer, COALESCE(bool_and(NULLIF(btrim(a.storage_url), '') IS NOT NULL
    AND COALESCE(a.size_bytes, 0) <= 104857600), true)
    INTO attachment_count, attachments_supported
    FROM public.message_attachments a WHERE a.message_id = source.id;
  IF attachment_count > 0 AND (sender.provider <> 'IMESSAGE' OR attachment_count > 10 OR NOT attachments_supported)
    THEN RETURN 'This sender cannot send all of the original attachments.'; END IF;
  IF (NULLIF(btrim(replace(source.body, chr(65532), '')), '') IS NULL AND attachment_count = 0)
    OR (sender.provider = 'TWILIO' AND char_length(source.body) > 1600) THEN
    RETURN 'This sender cannot send the original message content.';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.staff_retry_route_problem(public.messages, public.conversations, public.owned_numbers)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.preview_staff_message_retry(p_message_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  source public.messages;
  thread public.conversations;
  original_sender public.owned_numbers;
  original_problem text;
  attempt_state text;
  reason text;
  routes jsonb := '[]'::jsonb;
  is_confirmed_failure boolean;
  needs_duplicate_confirmation boolean;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO source FROM public.messages WHERE id = p_message_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable'; END IF;
  SELECT * INTO thread FROM public.conversations WHERE id = source.conversation_id;
  SELECT * INTO original_sender FROM public.owned_numbers WHERE id = thread.owned_number_id;
  original_problem := private.staff_retry_route_problem(source, thread, original_sender);
  IF source.twilio_reported_sender_address IS NOT NULL THEN
    -- A Messaging Service may have used another number in its sender pool.
    SELECT * INTO original_sender FROM public.owned_numbers n WHERE n.provider = 'TWILIO'
      AND private.owned_sender_address(n) = source.twilio_reported_sender_address
      AND (source.messaging_service_sid IS NULL OR n.messaging_service_sid = source.messaging_service_sid)
    ORDER BY (n.id = thread.owned_number_id) DESC, n.id LIMIT 1;
    original_problem := CASE WHEN original_sender.id IS NULL THEN 'The original Twilio sender is no longer available.'
      ELSE private.staff_retry_route_problem(source, thread, original_sender) END;
  ELSIF original_sender.provider = 'TWILIO' AND source.message_sid IS NOT NULL AND source.staff_retry_provider IS NULL THEN
    original_problem := 'Twilio did not record the original sending number. Choose a reviewed alternate sender.';
    original_sender := NULL;
  END IF;
  attempt_state := private.message_retry_outcome(source.id);
  is_confirmed_failure := source.direction = 'OUTBOUND' AND NOT source.is_reaction
    AND source.status IN ('FAILED', 'UNDELIVERED');
  needs_duplicate_confirmation := source.direction = 'OUTBOUND' AND NOT source.is_reaction AND NOT thread.is_group_chat
    AND source.status = 'AMBIGUOUS' AND COALESCE(original_sender.provider = 'IMESSAGE', false)
    AND source.resent_from_message_id IS NULL AND source.staff_retry_provider IS NULL AND NOT source.is_announcement;

  IF source.hidden_from_thread_at IS NOT NULL THEN reason := 'This message was removed from the thread.';
  ELSIF thread.status NOT IN ('OPEN', 'SNOOZED') THEN reason := 'The original conversation is no longer active.';
  ELSIF NOT (is_confirmed_failure OR needs_duplicate_confirmation) THEN reason := 'This message is not eligible for retry.';
  ELSIF attempt_state = 'sent' THEN reason := 'A linked attempt was sent.';
  ELSIF attempt_state = 'unconfirmed' THEN reason := 'A linked attempt is unconfirmed. Reconcile its outcome before retrying.';
  ELSIF attempt_state = 'queued' THEN reason := 'A linked attempt is queued.';
  ELSIF attempt_state = 'failed' THEN reason := 'Retry the latest failed attempt.';
  ELSIF attempt_state = 'dismissed' THEN reason := 'The failed retry was removed from the thread.';
  ELSIF EXISTS (SELECT 1 FROM public.automation_message_deliveries d WHERE d.message_id = source.id AND d.terminal_failure)
    THEN reason := 'Review the verified-destination recovery for this automated message.';
  ELSE
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'senderId', n.id, 'provider', n.provider, 'address', private.owned_sender_address(n),
      'label', n.label
    ) ORDER BY (n.id = original_sender.id) DESC, n.label, n.id), '[]'::jsonb) INTO routes
    FROM public.owned_numbers n
    WHERE (NOT needs_duplicate_confirmation OR (n.provider = 'TWILIO' AND n.sender_type = 'PHONE'))
      AND (n.id = original_sender.id OR n.sender_type = 'PHONE')
      AND (n.id IS DISTINCT FROM original_sender.id OR original_problem IS NULL)
      AND private.staff_retry_route_problem(source, thread, n) IS NULL;
  END IF;

  RETURN jsonb_build_object('originalSenderId', original_sender.id, 'destination', source.to_number_e164,
    'routes', routes, 'reason', reason, 'originalRouteProblem', original_problem,
    'attemptState', attempt_state, 'requiresDuplicateConfirmation', needs_duplicate_confirmation,
    'canRemove', is_confirmed_failure AND source.hidden_from_thread_at IS NULL
      AND attempt_state IS DISTINCT FROM 'queued' AND attempt_state IS DISTINCT FROM 'unconfirmed');
END;
$$;
REVOKE ALL ON FUNCTION public.preview_staff_message_retry(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_staff_message_retry(uuid) TO authenticated;

CREATE UNIQUE INDEX messages_one_staff_retry_per_source ON public.messages(resent_from_message_id)
WHERE staff_retry_provider IS NOT NULL;

CREATE FUNCTION private.ensure_staff_message_route(p_contact_id uuid, p_sender_id uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  route_id uuid;
BEGIN
  INSERT INTO public.conversations (contact_id, owned_number_id, status)
  VALUES (p_contact_id, p_sender_id, 'OPEN')
  ON CONFLICT (contact_id, owned_number_id) WHERE status IN ('OPEN', 'SNOOZED') AND NOT is_group_chat
  DO NOTHING RETURNING id INTO route_id;
  IF route_id IS NULL THEN
    SELECT id INTO STRICT route_id FROM public.conversations
    WHERE contact_id = p_contact_id AND owned_number_id = p_sender_id AND status IN ('OPEN', 'SNOOZED') AND NOT is_group_chat;
  END IF;
  RETURN route_id;
END;
$$;
REVOKE ALL ON FUNCTION private.ensure_staff_message_route(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.queue_staff_message_retry(
  p_message_id uuid, p_sender_id uuid, p_destination text, p_confirm_duplicate_risk boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  source public.messages;
  thread public.conversations;
  sender public.owned_numbers;
  preview jsonb;
  attempt_id uuid;
  existing_provider text;
  destination_thread_id uuid;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  actor := public.current_staff_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'Staff attribution required' USING ERRCODE = '42501'; END IF;

  -- Serialize repeat clicks, including two staff picking different senders.
  SELECT * INTO source FROM public.messages WHERE id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable'; END IF;
  SELECT id, CASE WHEN status = 'QUEUED' AND staff_sms_claimed_at IS NULL THEN staff_retry_provider END INTO attempt_id, existing_provider
    FROM public.messages WHERE resent_from_message_id = p_message_id
    AND staff_retry_provider IS NOT NULL;
  IF FOUND THEN RETURN jsonb_strip_nulls(jsonb_build_object('messageId', attempt_id, 'created', false, 'provider', existing_provider)); END IF;

  SELECT * INTO thread FROM public.conversations WHERE id = source.conversation_id FOR KEY SHARE;
  SELECT * INTO sender FROM public.owned_numbers WHERE id = p_sender_id FOR SHARE;
  PERFORM 1 FROM public.contacts WHERE id = thread.contact_id FOR SHARE;
  IF p_destination IS DISTINCT FROM source.to_number_e164 THEN
    RAISE EXCEPTION 'The destination changed. Review the recipient before retrying.';
  END IF;
  preview := public.preview_staff_message_retry(source.id);
  IF preview->>'reason' IS NOT NULL THEN RAISE EXCEPTION '%', preview->>'reason'; END IF;
  IF (preview->>'requiresDuplicateConfirmation')::boolean AND NOT COALESCE(p_confirm_duplicate_risk, false) THEN
    RAISE EXCEPTION 'Confirm the duplicate delivery risk before resending.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(preview->'routes') r WHERE r->>'senderId' = p_sender_id::text) THEN
    RAISE EXCEPTION '%', COALESCE(CASE WHEN preview->>'originalSenderId' = p_sender_id::text THEN preview->>'originalRouteProblem' END,
      private.staff_retry_route_problem(source, thread, sender), 'This sender is unavailable for retry.');
  END IF;

  destination_thread_id := thread.id;
  IF sender.id <> thread.owned_number_id THEN
    destination_thread_id := private.ensure_staff_message_route(thread.contact_id, sender.id);
  END IF;

  INSERT INTO public.messages (conversation_id, body, status, direction, from_number_e164, to_number_e164,
    created_by_staff_id, resent_from_message_id, is_announcement, staff_retry_provider, staff_retry_sender_address, announcement_batch_id)
  VALUES (destination_thread_id, source.body, 'QUEUED', 'OUTBOUND',
    CASE WHEN sender.sender_type = 'PHONE' THEN sender.phone_e164 END, source.to_number_e164,
    actor, source.id, source.is_announcement, sender.provider,
    private.owned_sender_address(sender),
    source.announcement_batch_id)
  RETURNING id INTO attempt_id;
  INSERT INTO public.message_attachments (message_id, storage_url, filename, mime_type, size_bytes, created_at)
  SELECT attempt_id, a.storage_url, a.filename, a.mime_type, a.size_bytes,
    statement_timestamp() + row_number() OVER (ORDER BY a.created_at, a.id) * interval '1 microsecond'
  FROM public.message_attachments a WHERE a.message_id = source.id;

  RETURN jsonb_build_object('messageId', attempt_id, 'created', true, 'provider', sender.provider);
END;
$$;
REVOKE ALL ON FUNCTION public.queue_staff_message_retry(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_staff_message_retry(uuid, uuid, text, boolean) TO authenticated;

CREATE INDEX messages_announcement_batch ON public.messages(announcement_batch_id, conversation_id)
WHERE announcement_batch_id IS NOT NULL;

CREATE FUNCTION public.queue_rejected_announcement_recipient(
  p_message_id uuid, p_batch_id uuid, p_contact_id uuid, p_sender_id uuid, p_destination text, p_body text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  existing_id uuid;
  draft public.messages;
  thread public.conversations;
  sender public.owned_numbers;
  problem text;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  actor := public.current_staff_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'Staff attribution required' USING ERRCODE = '42501'; END IF;
  IF p_batch_id IS NULL OR p_message_id IS NULL OR p_contact_id IS NULL OR p_sender_id IS NULL
    OR p_destination IS NULL OR p_body IS NULL THEN RAISE EXCEPTION 'Reviewed announcement details are required'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_batch_id::text || ':' || p_contact_id::text, 0));
  SELECT m.id INTO existing_id FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
  WHERE m.announcement_batch_id = p_batch_id AND c.contact_id = p_contact_id AND m.is_announcement
    AND m.resent_from_message_id IS NULL ORDER BY m.created_at LIMIT 1;
  IF existing_id IS NOT NULL THEN RETURN existing_id; END IF;

  SELECT * INTO sender FROM public.owned_numbers WHERE id = p_sender_id FOR SHARE;
  PERFORM 1 FROM public.contacts WHERE id = p_contact_id FOR SHARE;
  draft.to_number_e164 := p_destination;
  draft.body := p_body;
  thread.contact_id := p_contact_id;
  thread.owned_number_id := p_sender_id;
  thread.is_group_chat := false;
  problem := private.staff_retry_route_problem(draft, thread, sender);
  IF problem IS NOT NULL THEN RAISE EXCEPTION '%', problem; END IF;

  INSERT INTO public.messages (id, conversation_id, body, status, direction, from_number_e164, to_number_e164,
    created_by_staff_id, is_announcement, announcement_batch_id, staff_retry_provider, staff_retry_sender_address)
  VALUES (p_message_id, private.ensure_staff_message_route(p_contact_id, p_sender_id), p_body, 'QUEUED', 'OUTBOUND',
    CASE WHEN sender.sender_type = 'PHONE' THEN sender.phone_e164 END, p_destination,
    actor, true, p_batch_id, sender.provider, private.owned_sender_address(sender));
  RETURN p_message_id;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_rejected_announcement_recipient(uuid, uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_rejected_announcement_recipient(uuid, uuid, uuid, uuid, text, text) TO authenticated;

CREATE FUNCTION private.guard_staff_failure_metadata() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND (
    (TG_OP = 'INSERT' AND (NEW.hidden_from_thread_at IS NOT NULL OR NEW.staff_retry_provider IS NOT NULL
      OR NEW.staff_sms_claimed_at IS NOT NULL OR NEW.twilio_reported_sender_address IS NOT NULL))
    OR (TG_OP = 'UPDATE' AND (NEW.hidden_from_thread_at, NEW.hidden_from_thread_by, NEW.hidden_from_thread_historical_route_id,
      NEW.staff_retry_provider, NEW.staff_retry_sender_address, NEW.staff_sms_claimed_at, NEW.twilio_reported_sender_address)
       IS DISTINCT FROM (OLD.hidden_from_thread_at, OLD.hidden_from_thread_by, OLD.hidden_from_thread_historical_route_id,
      OLD.staff_retry_provider, OLD.staff_retry_sender_address, OLD.staff_sms_claimed_at, OLD.twilio_reported_sender_address))
  ) THEN RAISE EXCEPTION 'Use the failed-message workflow to change staff failure metadata' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_staff_failure_metadata() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_staff_failure_metadata
BEFORE INSERT OR UPDATE OF hidden_from_thread_at, hidden_from_thread_by, hidden_from_thread_historical_route_id,
  staff_retry_provider, staff_retry_sender_address, staff_sms_claimed_at, twilio_reported_sender_address ON public.messages
FOR EACH ROW EXECUTE FUNCTION private.guard_staff_failure_metadata();

CREATE OR REPLACE FUNCTION public.update_conversation_last_message()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  message_at timestamptz :=
    COALESCE(NEW.scheduled_dispatch_at, NEW.sent_at, NEW.received_at, NEW.created_at, now());
BEGIN
  IF NEW.hidden_from_thread_at IS NOT NULL OR NEW.is_reaction OR NEW.status IN ('SCHEDULED', 'CANCELED') THEN
    RETURN NEW;
  END IF;

  UPDATE public.conversations
  SET last_message_at = message_at, last_message_id = NEW.id, last_message_direction = NEW.direction
  WHERE id = NEW.conversation_id
    AND (last_message_at IS NULL OR message_at >= last_message_at);
  RETURN NEW;
END;
$$;

CREATE FUNCTION private.latest_visible_inbox_message(p_route_ids uuid[], p_excluded_id uuid DEFAULT NULL)
RETURNS public.messages LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT m.* FROM public.messages m
  WHERE m.conversation_id = ANY(p_route_ids) AND m.hidden_from_thread_at IS NULL
    AND m.id IS DISTINCT FROM p_excluded_id AND NOT m.is_reaction AND m.status NOT IN ('SCHEDULED', 'CANCELED')
  ORDER BY COALESCE(m.scheduled_dispatch_at, m.sent_at, m.received_at, m.created_at) DESC, m.id DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION private.latest_visible_inbox_message(uuid[], uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.hide_staff_failed_message(p_message_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  source public.messages;
  thread public.conversations;
  route_ids uuid[];
  route_id uuid;
  old_tip_id uuid;
  new_tip public.messages;
  exposed_route_id uuid;
  exposed_historical_route_id uuid;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION 'Active AdminStaff required' USING ERRCODE = '42501';
  END IF;
  actor := public.current_staff_id();
  IF actor IS NULL THEN RAISE EXCEPTION 'Staff attribution required' USING ERRCODE = '42501'; END IF;

  SELECT * INTO source FROM public.messages WHERE id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable'; END IF;
  IF source.hidden_from_thread_at IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT (public.preview_staff_message_retry(source.id)->>'canRemove')::boolean THEN
    RAISE EXCEPTION 'This message is not currently eligible for removal.';
  END IF;
  SELECT * INTO thread FROM public.conversations WHERE id = source.conversation_id;
  SELECT array_agg(c.id ORDER BY c.id) INTO route_ids FROM public.conversations c
  WHERE c.id = thread.id OR (thread.contact_id IS NOT NULL AND c.contact_id = thread.contact_id
    AND c.status IN ('OPEN', 'SNOOZED'));
  -- Confirmed replies take these locks in route order before updating the
  -- conversation summaries. Match that order for visibility and unread writes.
  FOREACH route_id IN ARRAY route_ids LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(route_id::text, 0));
  END LOOP;
  PERFORM 1 FROM public.conversations c WHERE c.id = ANY(route_ids) ORDER BY c.id FOR NO KEY UPDATE;

  old_tip_id := (private.latest_visible_inbox_message(route_ids)).id;
  new_tip := private.latest_visible_inbox_message(ARRAY[thread.id], source.id);
  UPDATE public.conversations SET last_message_id = new_tip.id, last_message_direction = new_tip.direction,
    last_message_at = COALESCE(new_tip.scheduled_dispatch_at, new_tip.sent_at, new_tip.received_at, new_tip.created_at)
  WHERE id = thread.id;

  IF old_tip_id = source.id THEN
    new_tip := private.latest_visible_inbox_message(route_ids, source.id);
    IF new_tip.direction = 'INBOUND' THEN
      DELETE FROM public.conversation_reads WHERE conversation_id = new_tip.conversation_id;
      exposed_route_id := new_tip.conversation_id;
      IF new_tip.is_historical_import THEN exposed_historical_route_id := new_tip.conversation_id; END IF;
    END IF;
  END IF;
  UPDATE public.messages SET hidden_from_thread_at = clock_timestamp(), hidden_from_thread_by = actor,
    hidden_from_thread_historical_route_id = exposed_historical_route_id WHERE id = source.id;
  RETURN exposed_route_id;
END;
$$;
REVOKE ALL ON FUNCTION public.hide_staff_failed_message(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hide_staff_failed_message(uuid) TO authenticated;

-- An explicit removal can expose historical inbound traffic. Preserve the
-- ordinary live-inbound rules and track that explicit unread on its route.
CREATE OR REPLACE FUNCTION public.get_unread_message_conversation_ids(p_conversation_ids uuid[] DEFAULT NULL)
RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN RAISE EXCEPTION 'not authorized'; END IF;
  RETURN ARRAY(
    SELECT c.id FROM public.conversations c
    WHERE c.status IN ('OPEN', 'SNOOZED')
      AND (p_conversation_ids IS NULL OR c.id = ANY(p_conversation_ids))
      AND NOT EXISTS (SELECT 1 FROM public.conversation_reads r WHERE r.conversation_id = c.id)
      AND (EXISTS (SELECT 1 FROM public.messages removed WHERE removed.hidden_from_thread_historical_route_id = c.id)
        OR EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id
          AND m.direction = 'INBOUND' AND NOT m.is_historical_import AND NOT m.is_reaction))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_unread_contact_conversation_count()
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN RAISE EXCEPTION 'not authorized'; END IF;
  RETURN (
    SELECT count(*)::integer FROM public.conversations c
    WHERE NOT c.is_group_chat AND c.status IN ('OPEN', 'SNOOZED')
      AND NOT EXISTS (SELECT 1 FROM public.conversation_reads r WHERE r.conversation_id = c.id)
      AND (EXISTS (SELECT 1 FROM public.messages removed WHERE removed.hidden_from_thread_historical_route_id = c.id)
        OR EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id
          AND m.direction = 'INBOUND' AND NOT m.is_historical_import AND NOT m.is_reaction))
  );
END;
$$;

CREATE FUNCTION public.get_announcement_recipient_attempts(p_message_ids uuid[])
RETURNS TABLE (root_id uuid, id uuid, status text, error_message text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH RECURSIVE attempts(root_id, id, status, error_message, created_at, path) AS (
    SELECT m.id, m.id, m.status, m.error_message, m.created_at, ARRAY[m.id]
    FROM public.messages m WHERE m.id = ANY(p_message_ids) AND m.is_announcement
    UNION ALL
    SELECT a.root_id, m.id, m.status, m.error_message, m.created_at, a.path || m.id
    FROM public.messages m JOIN attempts a ON m.resent_from_message_id = a.id
    WHERE m.is_announcement AND NOT m.id = ANY(a.path)
  )
  SELECT DISTINCT ON (a.root_id) a.root_id, a.id, a.status, a.error_message
  FROM attempts a
  ORDER BY a.root_id, (a.status IN ('SENT', 'DELIVERED', 'READ')) DESC, cardinality(a.path) DESC, a.created_at DESC, a.id DESC;
$$;
REVOKE ALL ON FUNCTION public.get_announcement_recipient_attempts(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_announcement_recipient_attempts(uuid[]) TO authenticated;

CREATE FUNCTION public.claim_staff_sms_retry(p_message_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  attempt public.messages;
  thread public.conversations;
  sender public.owned_numbers;
  route_problem text;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO attempt FROM public.messages WHERE id = p_message_id FOR UPDATE;
  IF NOT FOUND OR attempt.status <> 'QUEUED' OR attempt.staff_retry_provider IS DISTINCT FROM 'TWILIO'
    OR attempt.staff_sms_claimed_at IS NOT NULL OR attempt.message_sid IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO thread FROM public.conversations WHERE id = attempt.conversation_id;
  SELECT * INTO sender FROM public.owned_numbers WHERE id = thread.owned_number_id;
  route_problem := private.staff_retry_route_problem(attempt, thread, sender);
  UPDATE public.messages SET status = CASE WHEN route_problem IS NULL THEN 'SENDING' ELSE 'FAILED' END,
    staff_sms_claimed_at = CASE WHEN route_problem IS NULL THEN clock_timestamp() END,
    status_updated_at = clock_timestamp(), error_message = route_problem WHERE id = p_message_id;
  RETURN route_problem IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_staff_sms_retry(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_staff_sms_retry(uuid) TO service_role;

CREATE FUNCTION public.record_staff_sms_retry_status(
  p_message_id uuid, p_sid text, p_status text, p_from text DEFAULT NULL,
  p_messaging_service_sid text DEFAULT NULL, p_error_code integer DEFAULT NULL, p_error_message text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF nullif(p_sid, '') IS NULL OR p_status IS NULL OR p_status NOT IN ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'UNDELIVERED', 'FAILED') THEN
    RETURN false;
  END IF;
  UPDATE public.messages m SET message_sid = p_sid,
    twilio_reported_sender_address = COALESCE(nullif(p_from, ''), m.twilio_reported_sender_address),
    messaging_service_sid = COALESCE(p_messaging_service_sid, m.messaging_service_sid),
    status = CASE
      WHEN m.status IN ('READ', 'DELIVERED') THEN m.status
      WHEN m.status IN ('UNDELIVERED', 'FAILED') AND p_status <> 'DELIVERED' THEN m.status
      WHEN m.status = 'SENT' AND p_status IN ('QUEUED', 'SENDING') THEN m.status
      WHEN p_status = 'QUEUED' THEN 'SENDING'
      ELSE p_status
    END,
    status_updated_at = clock_timestamp(),
    sent_at = CASE WHEN p_status IN ('SENDING', 'SENT', 'DELIVERED') THEN COALESCE(m.sent_at, clock_timestamp()) ELSE m.sent_at END,
    delivered_at = CASE WHEN p_status = 'DELIVERED' THEN COALESCE(m.delivered_at, clock_timestamp()) ELSE m.delivered_at END,
    error_code = CASE WHEN m.status IN ('DELIVERED', 'READ') THEN m.error_code
      WHEN p_status IN ('FAILED', 'UNDELIVERED') THEN p_error_code WHEN p_status = 'DELIVERED' THEN NULL ELSE m.error_code END,
    error_message = CASE WHEN m.status IN ('DELIVERED', 'READ') THEN m.error_message
      WHEN p_status IN ('FAILED', 'UNDELIVERED') THEN p_error_message
      WHEN p_status = 'DELIVERED' OR m.status = 'AMBIGUOUS' THEN NULL ELSE m.error_message END
  WHERE m.id = p_message_id AND m.staff_retry_provider = 'TWILIO' AND m.staff_sms_claimed_at IS NOT NULL
    AND (m.message_sid IS NULL OR m.message_sid = p_sid);
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.record_staff_sms_retry_status(uuid, text, text, text, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_staff_sms_retry_status(uuid, text, text, text, text, integer, text) TO service_role;

CREATE INDEX messages_unclaimed_staff_sms ON public.messages(created_at, id)
WHERE staff_retry_provider = 'TWILIO' AND staff_sms_claimed_at IS NULL AND status = 'QUEUED';

-- A committed SMS retry survives a closed tab. The same single-use claim
-- guards the interactive request and this background dispatch.
CREATE FUNCTION private.dispatch_queued_staff_sms_retries() RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  endpoint text;
  dispatch_secret text;
BEGIN
  UPDATE public.messages AS m
  SET status = 'AMBIGUOUS', status_updated_at = clock_timestamp(), error_message = 'The retry acknowledgement was not received.'
  WHERE m.staff_retry_provider = 'TWILIO' AND m.staff_sms_claimed_at < now() - interval '15 minutes'
    AND m.status IN ('QUEUED', 'SENDING') AND m.message_sid IS NULL;

  IF NOT EXISTS (SELECT 1 FROM public.messages WHERE staff_retry_provider = 'TWILIO' AND staff_sms_claimed_at IS NULL
    AND status = 'QUEUED' AND created_at < now() - interval '15 seconds') THEN RETURN; END IF;
  endpoint := public.get_supabase_url();
  SELECT decrypted_secret INTO dispatch_secret FROM vault.decrypted_secrets WHERE name = 'scheduled_text_dispatch_secret';
  IF nullif(endpoint, '') IS NULL OR nullif(dispatch_secret, '') IS NULL THEN
    RAISE EXCEPTION 'Staff SMS retry dispatch is missing its URL or credential';
  END IF;

  PERFORM net.http_post(url := endpoint || '/functions/v1/send-message',
    headers := jsonb_build_object('x-staff-sms-dispatch', dispatch_secret, 'Content-Type', 'application/json'),
    body := jsonb_build_object('messageId', pending.id), timeout_milliseconds := 60000)
  FROM (SELECT m.id FROM public.messages m
    WHERE m.staff_retry_provider = 'TWILIO' AND m.staff_sms_claimed_at IS NULL AND m.status = 'QUEUED'
      AND m.created_at < now() - interval '15 seconds'
    ORDER BY m.created_at, m.id LIMIT 50) pending;
END;
$$;
REVOKE ALL ON FUNCTION private.dispatch_queued_staff_sms_retries() FROM PUBLIC, anon, authenticated, service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
    AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    PERFORM cron.schedule('dispatch-queued-staff-sms-retries', '* * * * *', 'SELECT private.dispatch_queued_staff_sms_retries()');
  END IF;
END;
$$;

-- Keep the connector lease and scheduled paths intact. Linked staff retries
-- additionally recheck their route at claim and use their persisted destination.
CREATE OR REPLACE FUNCTION public.claim_imessage_commands(
  p_connector_id text,
  p_limit integer DEFAULT 10
)
RETURNS SETOF jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role' AND current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_connector_id !~ '^[A-Za-z0-9._-]{1,100}$' THEN
    RAISE EXCEPTION 'Invalid connectorId';
  END IF;
  WITH stale AS (
    UPDATE public.imessage_commands c
    SET status = 'ambiguous', completed_at = now(),
        error = 'Connector claim lease expired; provider acceptance is unknown',
        updated_at = now()
    WHERE c.status = 'claimed'
      AND c.claimed_at < now() - interval '5 minutes'
      AND (
        c.command_type NOT IN ('mark_chat_read', 'mark_chat_unread', 'mark_alerts_read')
        OR c.attempts >= c.max_attempts
      )
    RETURNING c.message_id
  )
  UPDATE public.messages m
  SET status = 'AMBIGUOUS', status_updated_at = now(),
      error_message = 'Connector claim lease expired; provider acceptance is unknown'
  FROM stale
  WHERE m.id = stale.message_id
    AND m.status NOT IN ('SENT', 'DELIVERED', 'READ');

  RETURN QUERY
  WITH claimed AS (
    SELECT cmd.id,
      CASE
        WHEN cmd.command_type = 'send_message' AND m.staff_retry_provider IS NOT NULL THEN
          CASE
            WHEN m.status <> 'QUEUED' THEN 'The retry is no longer ready for dispatch.'
            WHEN m.staff_retry_provider <> 'IMESSAGE' THEN 'The retry is not routed to iMessage.'
            ELSE private.staff_retry_route_problem(m, c, sender)
          END
        WHEN cmd.command_type <> 'send_message' OR m.scheduled_at IS NULL THEN NULL
        WHEN m.status <> 'SENDING' THEN 'The scheduled message is no longer ready for dispatch.'
        WHEN sender.provider IS DISTINCT FROM 'IMESSAGE'
          OR NOT COALESCE(
            CASE WHEN c.is_group_chat THEN m.to_number_e164 = c.group_chat_id
            ELSE NOT ct.is_opted_out AND (m.to_number_e164 = ct.phone_e164 OR m.to_number_e164 = ct.email)
            END, false
          )
          THEN 'The scheduled recipient changed or opted out. Review the recipient before sending.'
      END AS rejection
    FROM public.imessage_commands cmd
    LEFT JOIN public.messages m ON m.id = cmd.message_id AND cmd.command_type = 'send_message'
    LEFT JOIN public.conversations c ON c.id = m.conversation_id AND (m.scheduled_at IS NOT NULL OR m.staff_retry_provider IS NOT NULL)
    LEFT JOIN public.owned_numbers sender ON sender.id = c.owned_number_id
    LEFT JOIN public.contacts ct ON ct.id = c.contact_id
    WHERE (
        cmd.status = 'queued'
        OR (
          cmd.status = 'claimed'
          AND cmd.claimed_at < now() - interval '5 minutes'
          AND cmd.command_type IN ('mark_chat_read', 'mark_chat_unread', 'mark_alerts_read')
        )
      )
      AND cmd.available_at <= now()
      AND cmd.attempts < cmd.max_attempts
      AND (m.scheduled_at IS NULL OR (m.scheduled_at <= now() AND m.status NOT IN ('SCHEDULED', 'CANCELED')))
    ORDER BY cmd.available_at, cmd.created_at
    FOR UPDATE OF cmd SKIP LOCKED
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
  ), updated AS (
    UPDATE public.imessage_commands c
    SET status = CASE WHEN claimed.rejection IS NULL THEN 'claimed' ELSE 'failed' END,
        claimed_at = CASE WHEN claimed.rejection IS NULL THEN now() ELSE c.claimed_at END,
        claimed_by = CASE WHEN claimed.rejection IS NULL THEN p_connector_id ELSE c.claimed_by END,
        attempts = c.attempts + CASE WHEN claimed.rejection IS NULL THEN 1 ELSE 0 END,
        claim_generation = CASE WHEN claimed.rejection IS NULL THEN c.claim_generation + 1 ELSE c.claim_generation END,
        execution_started_at = CASE WHEN claimed.rejection IS NULL THEN now() ELSE c.execution_started_at END,
        completed_at = CASE WHEN claimed.rejection IS NULL THEN c.completed_at ELSE now() END,
        error = COALESCE(claimed.rejection, c.error),
        updated_at = now(),
        conversation_id = COALESCE(
          c.conversation_id,
          (SELECT m.conversation_id FROM public.messages m WHERE m.id = c.message_id)
        )
    FROM claimed
    WHERE c.id = claimed.id
    RETURNING c.*, claimed.rejection
  ), tagged AS (
    UPDATE public.messages m
    SET imessage_temp_guid = CASE WHEN u.rejection IS NULL
          THEN COALESCE(m.imessage_temp_guid, u.id::text) ELSE m.imessage_temp_guid END,
        status = CASE
          WHEN u.rejection IS NOT NULL THEN 'FAILED'
          WHEN m.status = 'QUEUED' THEN 'SENDING'
          ELSE m.status
        END,
        error_message = COALESCE(u.rejection, m.error_message),
        status_updated_at = CASE
          WHEN u.rejection IS NOT NULL OR m.status = 'QUEUED' THEN now()
          ELSE m.status_updated_at
        END
    FROM updated u
    WHERE u.command_type = 'send_message'
      AND m.id = u.message_id
      AND (u.rejection IS NULL OR m.status = 'SENDING'
        OR (m.staff_retry_provider = 'IMESSAGE' AND m.status = 'QUEUED'))
    RETURNING m.id
  )
  SELECT jsonb_build_object(
    'id', u.id,
    'type', u.command_type,
    'payload', jsonb_strip_nulls(
      (u.payload - ARRAY['imessageGuid', 'participant'])
      || jsonb_build_object(
        'text', CASE WHEN u.command_type = 'send_message'
          THEN COALESCE(u.payload->>'text', m.body)
        END,
        'to', CASE WHEN c.is_group_chat IS FALSE THEN recipient.address END,
        'chatId', CASE WHEN c.is_group_chat THEN recipient.address END,
        'chatGuid', CASE
          WHEN c.is_group_chat THEN recipient.address
          WHEN c.id IS NOT NULL AND recipient.address IS NOT NULL
            THEN 'iMessage;-;' || recipient.address
        END,
        'guid', COALESCE(
          u.payload->>'guid',
          u.payload->>'messageGuid',
          u.payload->>'imessageGuid',
          m.imessage_guid
        ),
        'messageGuid', COALESCE(
          u.payload->>'messageGuid',
          u.payload->>'guid',
          u.payload->>'imessageGuid',
          m.imessage_guid
        ),
        'editedMessage', CASE WHEN u.command_type = 'edit_message'
          THEN COALESCE(u.payload->>'editedMessage', u.payload->>'text', m.body)
        END,
        'backwardsCompatibilityMessage', CASE WHEN u.command_type = 'edit_message'
          THEN COALESCE(
            u.payload->>'backwardsCompatibilityMessage',
            u.payload->>'editedMessage',
            u.payload->>'text',
            m.body
          )
        END,
        'address', COALESCE(u.payload->>'address', u.payload->>'participant'),
        'replyToGuid', COALESCE(
          u.payload->>'replyToGuid',
          u.payload->>'replyToMessageGuid'
        ),
        'mediaUrls', CASE WHEN u.command_type = 'send_message' THEN COALESCE((
          SELECT jsonb_agg(a.storage_url ORDER BY a.created_at, a.id)
          FROM public.message_attachments a
          WHERE a.message_id = m.id
        ), '[]'::jsonb) END,
        'tempGuid', CASE WHEN u.command_type = 'send_message' THEN u.id::text END,
        'correlation', CASE WHEN u.command_type = 'send_message' THEN u.id::text END
      )
    ),
    'attempts', u.attempts,
    'claimGeneration', u.claim_generation
  )
  FROM updated u
  LEFT JOIN public.messages m ON m.id = u.message_id
  LEFT JOIN public.conversations c ON c.id = CASE
    WHEN u.command_type = 'send_message' AND m.scheduled_at IS NOT NULL THEN m.conversation_id
    ELSE COALESCE(u.conversation_id, m.conversation_id)
  END
  LEFT JOIN public.contacts ct ON ct.id = c.contact_id
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN u.command_type = 'send_message' AND (m.scheduled_at IS NOT NULL OR m.staff_retry_provider IS NOT NULL)
        THEN m.to_number_e164
      WHEN c.is_group_chat THEN c.group_chat_id
      ELSE COALESCE(ct.phone_e164, ct.email)
    END AS address
  ) recipient
  WHERE u.rejection IS NULL;
END;
$$;

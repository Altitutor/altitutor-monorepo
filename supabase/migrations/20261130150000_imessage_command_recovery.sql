-- Recoverable connector completion reports and fenced claim renewal (DEV-517).
-- Additive: old complete_imessage_command remains for rollback. New Bridges send
-- claimGeneration and read disposition. Old Bridges ignore both and still complete
-- a command they currently own. Deploy this migration and imessage-connector
-- before or with the Bridge build. Do not restart production from this change.

ALTER TABLE public.imessage_commands
  ADD COLUMN IF NOT EXISTS claim_generation bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS execution_started_at timestamptz;

COMMENT ON COLUMN public.imessage_commands.claim_generation IS
  'Increments on each successful claim. Completion and renewal from an older generation are rejected.';
COMMENT ON COLUMN public.imessage_commands.execution_started_at IS
  'Start of the current claim generation. Renewal cannot extend it past 30 minutes.';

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
    LEFT JOIN public.conversations c ON c.id = m.conversation_id AND m.scheduled_at IS NOT NULL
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
      AND (u.rejection IS NULL OR m.status = 'SENDING')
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
      WHEN u.command_type = 'send_message' AND m.scheduled_at IS NOT NULL THEN m.to_number_e164
      WHEN c.is_group_chat THEN c.group_chat_id
      ELSE COALESCE(ct.phone_e164, ct.email)
    END AS address
  ) recipient
  WHERE u.rejection IS NULL;
END;
$$;


CREATE OR REPLACE FUNCTION public.report_imessage_command(
  p_command_id uuid,
  p_connector_id text,
  p_status text,
  p_result jsonb DEFAULT '{}'::jsonb,
  p_error text DEFAULT NULL,
  p_claim_generation bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_command public.imessage_commands;
  v_existing_guid text;
  v_new_guid text;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role' AND current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_connector_id !~ '^[A-Za-z0-9._-]{1,100}$' THEN
    RAISE EXCEPTION 'Invalid connectorId';
  END IF;
  IF p_status NOT IN ('succeeded', 'failed', 'ambiguous') THEN
    RAISE EXCEPTION 'Invalid completion status';
  END IF;

  SELECT * INTO v_command
  FROM public.imessage_commands
  WHERE id = p_command_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('disposition', 'unresolved', 'commandId', p_command_id, 'status', NULL);
  END IF;

  IF p_claim_generation IS NOT NULL
     AND v_command.claim_generation IS DISTINCT FROM p_claim_generation THEN
    RETURN jsonb_build_object(
      'disposition', 'conflicting', 'commandId', v_command.id, 'status', v_command.status
    );
  END IF;

  v_existing_guid := NULLIF(v_command.result->>'guid', '');
  v_new_guid := NULLIF(COALESCE(p_result, '{}'::jsonb)->>'guid', '');

  IF v_command.status = p_status
     AND v_command.status IN ('succeeded', 'failed', 'ambiguous', 'cancelled') THEN
    IF v_command.status = 'succeeded'
       AND v_existing_guid IS NOT NULL
       AND v_new_guid IS NOT NULL
       AND v_existing_guid IS DISTINCT FROM v_new_guid THEN
      RETURN jsonb_build_object(
        'disposition', 'conflicting', 'commandId', v_command.id, 'status', v_command.status
      );
    END IF;
    RETURN jsonb_build_object(
      'disposition', 'already_equivalent', 'commandId', v_command.id, 'status', v_command.status
    );
  END IF;

  IF v_command.status IN ('succeeded', 'failed', 'cancelled') THEN
    RETURN jsonb_build_object(
      'disposition', 'conflicting', 'commandId', v_command.id, 'status', v_command.status
    );
  END IF;

  IF v_command.status = 'ambiguous' THEN
    IF p_status = 'succeeded'
       AND v_command.claimed_by IS NOT DISTINCT FROM p_connector_id
       AND v_new_guid IS NOT NULL
       AND v_command.command_type = 'send_message' THEN
      UPDATE public.imessage_commands
      SET status = 'succeeded',
          completed_at = COALESCE(completed_at, now()),
          result = COALESCE(p_result, '{}'::jsonb),
          error = NULL,
          updated_at = now()
      WHERE id = p_command_id
      RETURNING * INTO v_command;
      IF v_command.message_id IS NOT NULL THEN
        UPDATE public.messages
        SET imessage_guid = COALESCE(v_new_guid, imessage_guid),
            imessage_temp_guid = COALESCE(
              NULLIF(p_result->>'tempGuid', ''), imessage_temp_guid, v_command.id::text
            ),
            message_sid = COALESCE(NULLIF(p_result->>'messageId', ''), message_sid),
            status = CASE WHEN status IN ('READ', 'DELIVERED') THEN status ELSE 'SENT' END,
            sent_at = COALESCE(sent_at, NULLIF(p_result->>'sentAt', '')::timestamptz, now()),
            status_updated_at = now(),
            error_message = NULL,
            provider_error_code = NULL
        WHERE id = v_command.message_id;
      END IF;
      RETURN jsonb_build_object(
        'disposition', 'accepted', 'commandId', v_command.id, 'status', v_command.status
      );
    END IF;
    RETURN jsonb_build_object(
      'disposition', 'conflicting', 'commandId', v_command.id, 'status', v_command.status
    );
  END IF;

  IF v_command.status <> 'claimed' OR v_command.claimed_by IS DISTINCT FROM p_connector_id THEN
    RETURN jsonb_build_object(
      'disposition', 'unresolved', 'commandId', v_command.id, 'status', v_command.status
    );
  END IF;

  v_command := public.complete_imessage_command(
    p_command_id,
    p_connector_id,
    p_status,
    COALESCE(p_result, '{}'::jsonb),
    p_error
  );
  RETURN jsonb_build_object(
    'disposition', 'accepted',
    'commandId', v_command.id,
    'status', v_command.status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_imessage_command_claim(
  p_command_id uuid,
  p_connector_id text,
  p_claim_generation bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_command public.imessage_commands;
BEGIN
  IF COALESCE(auth.jwt()->>'role', '') <> 'service_role' AND current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_connector_id !~ '^[A-Za-z0-9._-]{1,100}$' THEN
    RAISE EXCEPTION 'Invalid connectorId';
  END IF;

  SELECT * INTO v_command
  FROM public.imessage_commands
  WHERE id = p_command_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_command.status <> 'claimed'
     OR v_command.claimed_by IS DISTINCT FROM p_connector_id
     OR v_command.claim_generation IS DISTINCT FROM p_claim_generation THEN
    RETURN jsonb_build_object('disposition', 'conflicting', 'commandId', p_command_id);
  END IF;
  IF COALESCE(v_command.execution_started_at, v_command.claimed_at, v_command.created_at)
     < now() - interval '30 minutes' THEN
    RETURN jsonb_build_object('disposition', 'conflicting', 'commandId', p_command_id);
  END IF;

  UPDATE public.imessage_commands
  SET claimed_at = now(), updated_at = now()
  WHERE id = p_command_id;
  RETURN jsonb_build_object('disposition', 'accepted', 'commandId', p_command_id);
END;
$$;

REVOKE ALL ON FUNCTION public.report_imessage_command(uuid, text, text, jsonb, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.renew_imessage_command_claim(uuid, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_imessage_command(uuid, text, text, jsonb, text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_imessage_command_claim(uuid, text, bigint) TO service_role;

COMMENT ON FUNCTION public.report_imessage_command(uuid, text, text, jsonb, text, bigint) IS
  'Accepts a connector completion, returns already_equivalent for the same outcome, reconciles an ambiguous send only from a provider GUID, and rejects stale generations.';
COMMENT ON FUNCTION public.renew_imessage_command_claim(uuid, text, bigint) IS
  'Extends one active claim lease for the same generation. Heartbeats do not call this. Renewal stops 30 minutes after execution started.';

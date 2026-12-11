alter table public.messages add column admin_agent_draft_recipient jsonb;

-- A stopped retry retires only unsaved request IDs. A late queue call
-- must see the same disposition as the operator who stopped the retry.
create table public.admin_agent_stopped_text_requests (
  staff_id uuid not null references public.staff(id) on delete cascade,
  request_id uuid not null,
  stopped_at timestamptz not null default now(),
  primary key (staff_id, request_id)
);
alter table public.admin_agent_stopped_text_requests enable row level security;
revoke all on public.admin_agent_stopped_text_requests from public, anon, authenticated;
grant select on public.admin_agent_stopped_text_requests to authenticated;
create policy admin_agent_stopped_text_requests_read on public.admin_agent_stopped_text_requests
  for select to authenticated using (staff_id=(select public.current_staff_id()) and (select public.is_adminstaff_active()));

create function public.stop_admin_agent_text_retry(p_actor uuid, p_conversation_id uuid, p_request_ids uuid[])
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare
  creator_id uuid := public.current_staff_id();
  requested_id uuid;
  saved public.messages;
  saved_ids uuid[] := '{}';
begin
  if creator_id is null or not (select public.is_adminstaff_active())
    or p_actor is distinct from (select auth.uid())
    or nullif((select auth.jwt())->>'client_id', '') is not null then
    raise exception 'Active AdminWeb Staff required' using errcode='42501';
  end if;
  if p_conversation_id is null or coalesce(cardinality(p_request_ids),0) not between 1 and 2
    or array_position(p_request_ids,null) is not null then
    raise exception 'Provide the original conversation and send request IDs.' using errcode='22023';
  end if;

  for requested_id in select distinct id from unnest(p_request_ids) id order by id loop
    perform pg_advisory_xact_lock(hashtextextended(creator_id::text || ':' || requested_id::text,532));
    select * into saved from public.messages where id=requested_id;
    if found then
      if saved.created_by_staff_id is distinct from creator_id or saved.conversation_id is distinct from p_conversation_id
        or saved.admin_agent_draft_recipient is null then
        raise exception 'This message request was already used for a different text.' using errcode='23505';
      end if;
      saved_ids := array_append(saved_ids,saved.id);
    else
      insert into public.admin_agent_stopped_text_requests(staff_id,request_id) values (creator_id,requested_id)
      on conflict do nothing;
    end if;
  end loop;
  return saved_ids;
end;
$$;
revoke all on function public.stop_admin_agent_text_retry(uuid,uuid,uuid[]) from public, anon;
grant execute on function public.stop_admin_agent_text_retry(uuid,uuid,uuid[]) to authenticated;

-- The normal queue and provider claims preserve the reviewed contact,
-- profile owner, sender and delivery address of explicitly sent Agent drafts.
-- An imported draft carries the reviewed contact and linked profile identity.
-- The operator still uses the ordinary queue and scheduler. Hold the contact
-- lock until its recipient has been verified and the message has been saved.
create function public.queue_admin_agent_draft_text(
  p_recipient jsonb, p_message jsonb, p_actor uuid, p_scheduled_at timestamptz default null,
  p_message_id uuid default gen_random_uuid(), p_attachments jsonb default '[]', p_recover_only boolean default false
)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  creator_id uuid := public.current_staff_id();
  recipient public.contacts;
  reviewed_sender public.owned_numbers;
  sender_route jsonb;
  dispatch_recipient jsonb;
  draft_conversation_id uuid := (p_message->>'conversation_id')::uuid;
  destination text := p_message->>'to_number_e164';
  message_id uuid;
  existing public.messages;
  expected_sender uuid;
  expected_recipient jsonb;
begin
  if creator_id is null or not (select public.is_adminstaff_active())
    or p_actor is distinct from (select auth.uid())
    or nullif((select auth.jwt())->>'client_id', '') is not null then
    raise exception 'Active AdminWeb Staff required' using errcode='42501';
  end if;

  if jsonb_typeof(p_attachments) is distinct from 'array' then
    raise exception 'Attachments must be an array.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(creator_id::text || ':' || p_message_id::text,532));
  if exists (select 1 from public.admin_agent_stopped_text_requests
      where staff_id=creator_id and request_id=p_message_id) then
    if p_recover_only then return null; end if;
    raise exception 'This send request was stopped.' using errcode='PT410';
  end if;
  loop
    -- Recover the exact saved attempt even if it is now past its schedule.
    select * into existing from public.messages where id=p_message_id;
    if found then
      select coalesce((p_message->>'sender_id')::uuid,c.owned_number_id) into expected_sender
      from public.conversations c where c.id=existing.conversation_id;
      expected_recipient := case when p_recipient is null
        then jsonb_build_object('groupChatId',destination,'senderId',expected_sender)
        else p_recipient || jsonb_build_object('senderId',expected_sender) end;
      expected_recipient := expected_recipient || jsonb_build_object('senderRoute',p_message->'sender_route');
      if existing.created_by_staff_id is distinct from creator_id
        or (draft_conversation_id is not null and existing.conversation_id is distinct from draft_conversation_id)
        or existing.scheduled_at is distinct from p_scheduled_at
        or existing.body is distinct from p_message->>'body'
        or existing.to_number_e164 is distinct from destination
        or existing.resent_from_message_id is distinct from (p_message->>'resent_from_message_id')::uuid
        or existing.onboarding_journey_id is distinct from (p_message->>'onboarding_journey_id')::uuid
        or existing.onboarding_purpose is distinct from p_message->>'onboarding_purpose'
        or existing.admin_agent_draft_recipient is distinct from expected_recipient
        or array(select jsonb_build_array(a.storage_url,a.filename,a.mime_type,a.size_bytes)
          from public.message_attachments a where a.message_id=existing.id order by 1)
        is distinct from array(select jsonb_build_array(a.storage_url,a.filename,a.mime_type,a.size_bytes)
          from jsonb_to_recordset(p_attachments) as a(storage_url text,filename text,mime_type text,size_bytes bigint)
          order by 1) then
        raise exception 'This message request was already used for a different text.' using errcode='23505';
      end if;
      return existing.id;
    end if;

    if p_recover_only then return null; end if;
    exit when dispatch_recipient is not null;

    if p_recipient is null then
      select sender.* into reviewed_sender
      from public.conversations c join public.owned_numbers sender on sender.id=c.owned_number_id
      where c.id=draft_conversation_id and c.status in ('OPEN','SNOOZED') and c.is_group_chat and c.group_chat_id=destination and sender.provider='IMESSAGE'
        and (p_message->>'sender_id' is null or sender.id=(p_message->>'sender_id')::uuid)
      for no key update of c for share of sender;
      if not found then
        raise exception 'The recipient changed. Ask Alti Agent to prepare a fresh draft.' using errcode='PT409';
      end if;
      dispatch_recipient := jsonb_build_object('groupChatId',destination,'senderId',reviewed_sender.id);
    else
      select * into recipient from public.contacts
      where id=(p_recipient->>'contactId')::uuid and retired_at is null and not is_opted_out for share;
      if not found or jsonb_build_object('contactId',recipient.id,'studentId',recipient.student_id,
        'parentId',recipient.parent_id,'staffId',recipient.staff_id) is distinct from p_recipient then
        raise exception 'The recipient changed. Ask Alti Agent to prepare a fresh draft.' using errcode='PT409';
      end if;
      select sender.* into reviewed_sender from public.conversations conversation
      join public.owned_numbers sender on sender.id=conversation.owned_number_id
      where conversation.id=draft_conversation_id and conversation.status in ('OPEN','SNOOZED')
        and conversation.contact_id=recipient.id and not conversation.is_group_chat
        and (p_message->>'sender_id' is null or sender.id=(p_message->>'sender_id')::uuid)
      for no key update of conversation for share of sender;
      if not found or (destination=recipient.phone_e164 or
        (reviewed_sender.provider='IMESSAGE' and lower(btrim(destination))=lower(btrim(recipient.email)))) is not true then
        raise exception 'The recipient changed. Ask Alti Agent to prepare a fresh draft.' using errcode='PT409';
      end if;
      dispatch_recipient := p_recipient || jsonb_build_object('senderId',reviewed_sender.id);
    end if;
    sender_route := jsonb_build_object('provider',reviewed_sender.provider,'address',
      case when reviewed_sender.sender_type='ALPHANUMERIC' then reviewed_sender.alphanumeric_sender_id else reviewed_sender.phone_e164 end);
    if sender_route->>'address' is null or sender_route is distinct from p_message->'sender_route' then
      raise exception 'The recipient changed. Ask Alti Agent to prepare a fresh draft.' using errcode='PT409';
    end if;
    dispatch_recipient := dispatch_recipient || jsonb_build_object('senderRoute',sender_route);
    -- Check again after acquiring the native conversation lock.
  end loop;

  if p_scheduled_at is not null then
    message_id := public.create_scheduled_admin_text(draft_conversation_id,p_message->>'body',destination,p_scheduled_at,
      p_message->>'from_number_e164',p_attachments,(p_message->>'resent_from_message_id')::uuid,
      (p_message->>'onboarding_journey_id')::uuid,p_message->>'onboarding_purpose',p_message_id);
    update public.messages set admin_agent_draft_recipient=dispatch_recipient where id=message_id
      and admin_agent_draft_recipient is null;
    if not found then
      raise exception 'This message request was already used for a different text.' using errcode='23505';
    end if;
  else
    insert into public.messages (id, conversation_id, direction, status, body, from_number_e164,
      to_number_e164, created_by_staff_id, resent_from_message_id, onboarding_journey_id, onboarding_purpose,
      admin_agent_draft_recipient)
    values (p_message_id,draft_conversation_id,'OUTBOUND','QUEUED',p_message->>'body',p_message->>'from_number_e164',
      destination,creator_id,(p_message->>'resent_from_message_id')::uuid,
      (p_message->>'onboarding_journey_id')::uuid,p_message->>'onboarding_purpose',dispatch_recipient)
    returning id into message_id;
    insert into public.message_attachments(message_id,storage_url,filename,mime_type,size_bytes)
    select message_id,a.storage_url,a.filename,a.mime_type,a.size_bytes
    from jsonb_to_recordset(p_attachments) as a(storage_url text,filename text,mime_type text,size_bytes bigint);
  end if;
  return message_id;
end;
$$;
revoke all on function public.queue_admin_agent_draft_text(jsonb,jsonb,uuid,timestamptz,uuid,jsonb,boolean) from public, anon;
grant execute on function public.queue_admin_agent_draft_text(jsonb,jsonb,uuid,timestamptz,uuid,jsonb,boolean) to authenticated;

create function private.admin_agent_draft_recipient_current(
  p_recipient jsonb, p_conversation uuid, p_destination text, p_provider text
)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare current_recipient jsonb;
begin
  if p_recipient is null then return true; end if;
  if p_recipient ? 'groupChatId' then
    select jsonb_build_object('groupChatId',c.group_chat_id,'senderId',sender.id,'senderRoute',
      jsonb_build_object('provider',sender.provider,'address',
        case when sender.sender_type='ALPHANUMERIC' then sender.alphanumeric_sender_id else sender.phone_e164 end))
    into current_recipient
    from public.conversations c join public.owned_numbers sender on sender.id=c.owned_number_id
    where c.id=p_conversation and c.status in ('OPEN','SNOOZED') and c.is_group_chat and c.group_chat_id=p_destination and sender.provider=p_provider;
    return found and p_recipient=current_recipient;
  end if;
  select jsonb_build_object('contactId',contact.id,'studentId',contact.student_id,
    'parentId',contact.parent_id,'staffId',contact.staff_id,'senderId',sender.id,'senderRoute',
    jsonb_build_object('provider',sender.provider,'address',
      case when sender.sender_type='ALPHANUMERIC' then sender.alphanumeric_sender_id else sender.phone_e164 end))
  into current_recipient
  from public.conversations conversation
  join public.contacts contact on contact.id=conversation.contact_id
  join public.owned_numbers sender on sender.id=conversation.owned_number_id
  where conversation.id=p_conversation and conversation.status in ('OPEN','SNOOZED') and not conversation.is_group_chat
    and not contact.is_opted_out and contact.retired_at is null and sender.provider=p_provider
    and (p_destination=contact.phone_e164 or
      (p_provider='IMESSAGE' and lower(btrim(p_destination))=lower(btrim(contact.email))))
  for share of contact;
  return found and p_recipient=current_recipient;
end;
$$;
revoke all on function private.admin_agent_draft_recipient_current(jsonb,uuid,text,text) from public, anon, authenticated, service_role;

-- Preserve a later assignment, even when the same Staff member is reassigned.
ALTER TABLE public.conversations ADD COLUMN assignment_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.messages ADD COLUMN sms_assignment_revision bigint;

CREATE FUNCTION private.advance_conversation_assignment_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.assignment_revision := OLD.assignment_revision + 1;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.advance_conversation_assignment_revision() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER advance_conversation_assignment_revision
  BEFORE UPDATE OF assigned_staff_id ON public.conversations FOR EACH ROW
  WHEN (OLD.assigned_staff_id IS DISTINCT FROM NEW.assigned_staff_id)
  EXECUTE FUNCTION private.advance_conversation_assignment_revision();

-- Ordinary scheduled Twilio delivery stores the assignment it can clear.
CREATE FUNCTION private.capture_scheduled_sms_assignment_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  SELECT CASE WHEN c.assigned_staff_id=NEW.created_by_staff_id AND NEW.created_by_staff_id IS NOT NULL
    THEN c.assignment_revision ELSE -1 END INTO NEW.sms_assignment_revision
  FROM public.conversations c JOIN public.owned_numbers n ON n.id=c.owned_number_id
  WHERE c.id=NEW.conversation_id AND n.provider='TWILIO';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.capture_scheduled_sms_assignment_revision() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER capture_scheduled_sms_assignment_revision
  BEFORE UPDATE OF status ON public.messages FOR EACH ROW
  WHEN (OLD.status='SCHEDULED' AND NEW.status='SENDING' AND NEW.scheduled_at IS NOT NULL
    AND NEW.direction='OUTBOUND' AND NEW.admin_agent_draft_recipient IS NULL AND NEW.staff_retry_provider IS NULL)
  EXECUTE FUNCTION private.capture_scheduled_sms_assignment_revision();

CREATE OR REPLACE FUNCTION private.sync_reply_read_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_contact_id uuid;
  v_conversation_id uuid;
  v_conversation public.conversations;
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
    IF NEW.admin_agent_draft_recipient#>>'{senderRoute,provider}'='TWILIO' OR NEW.sms_assignment_revision IS NOT NULL THEN
      SELECT * INTO v_conversation FROM public.conversations WHERE id=v_conversation_id FOR UPDATE;
      -- Automatic read must respect the same assignment as the dispatch
      -- receipt. A sibling conversation has no assignment bound to this send.
      IF v_conversation.assigned_staff_id IS NOT NULL AND (
        v_conversation_id<>NEW.conversation_id OR
        v_conversation.assignment_revision IS DISTINCT FROM NEW.sms_assignment_revision
      ) THEN CONTINUE; END IF;
    END IF;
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

-- Twilio verifies the persisted recipient before any provider call.
CREATE OR REPLACE FUNCTION public.claim_automation_message_send(p_message_id uuid,p_destination text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d public.automation_message_deliveries%ROWTYPE;
  m public.messages%ROWTYPE;
  sender_id uuid;
  preview jsonb;
BEGIN
  IF COALESCE((SELECT auth.jwt())->>'role','') <> 'service_role' AND session_user <> 'postgres' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO m FROM public.messages WHERE id=p_message_id;
  IF m.admin_agent_draft_recipient IS NOT NULL THEN
    SELECT * INTO m FROM public.messages WHERE id=p_message_id FOR UPDATE;
    IF NOT FOUND OR (m.scheduled_at IS NULL AND m.status IS DISTINCT FROM 'QUEUED')
      OR (m.scheduled_at IS NOT NULL AND m.status IS DISTINCT FROM 'SENDING') THEN
      RETURN jsonb_build_object('dispatch',false);
    END IF;
    IF m.to_number_e164 IS DISTINCT FROM p_destination OR NOT private.admin_agent_draft_recipient_current(
      m.admin_agent_draft_recipient,m.conversation_id,p_destination,'TWILIO') THEN
      RAISE EXCEPTION 'The reviewed recipient changed or opted out. Review the recipient before sending.' USING ERRCODE='PT409';
    END IF;
    UPDATE public.messages SET
      status='SENDING',status_updated_at=clock_timestamp(),
      sms_assignment_revision=(SELECT c.assignment_revision FROM public.conversations c
        WHERE c.id=m.conversation_id AND c.assigned_staff_id=m.created_by_staff_id)
    WHERE id=m.id;
    RETURN jsonb_build_object('dispatch',true);
  END IF;
  SELECT * INTO d FROM public.automation_message_deliveries d0
    WHERE d0.message_id=p_message_id OR EXISTS(SELECT 1 FROM public.automation_message_recovery_attempts a WHERE a.message_id=p_message_id AND a.delivery_id=d0.id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('dispatch',NOT EXISTS(SELECT 1 FROM public.automation_message_recovery_attempts WHERE message_id=p_message_id));
  END IF;
  -- All message UPDATE triggers lock message then delivery. Match that order.
  SELECT * INTO m FROM public.messages WHERE id=p_message_id FOR UPDATE;
  SELECT * INTO d FROM public.automation_message_deliveries WHERE id=d.id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('dispatch',false); END IF;
  IF p_message_id <> d.message_id AND p_message_id IS DISTINCT FROM d.recovery_message_id THEN
    RETURN jsonb_build_object('dispatch',false);
  END IF;
  SELECT owned_number_id INTO sender_id FROM public.conversations WHERE id=m.conversation_id;
  IF d.recovery_message_id=p_message_id AND m.status <> 'QUEUED' THEN
    RETURN jsonb_build_object('dispatch',false);
  ELSIF d.message_id=p_message_id AND d.terminal_failure THEN
    RETURN jsonb_build_object('dispatch',false);
  END IF;
  IF EXISTS(SELECT 1 FROM public.automation_destination_blocks WHERE owned_number_id=sender_id AND destination=p_destination) THEN
    RETURN jsonb_build_object('dispatch',false,'blocked',true);
  END IF;
  IF d.recovery_message_id=p_message_id THEN
    IF m.status <> 'QUEUED' THEN RETURN jsonb_build_object('dispatch',false); END IF;
    preview := public.preview_automation_message_recovery(d.message_id);
    IF preview->>'destination' IS DISTINCT FROM p_destination OR m.to_number_e164 IS DISTINCT FROM p_destination
      OR (preview->>'contactId')::uuid IS DISTINCT FROM (SELECT contact_id FROM public.conversations WHERE id=m.conversation_id)
      OR EXISTS(SELECT 1 FROM public.contacts WHERE id=(preview->>'contactId')::uuid AND is_opted_out) THEN
      RAISE EXCEPTION 'Recipient changed. Review the current details before sending.';
    END IF;
    -- Once a dispatch is claimed, a lost response must never blindly resend it.
    UPDATE public.messages SET status='SENDING' WHERE id=p_message_id;
  ELSIF d.terminal_failure THEN RETURN jsonb_build_object('dispatch',false);
  END IF;
  RETURN jsonb_build_object('dispatch',true,'recovery',d.recovery_message_id=p_message_id);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_automation_message_send(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_automation_message_send(uuid,text) TO service_role;


-- Recheck after scheduling and again when the iMessage connector claims the command.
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
  IF COALESCE((SELECT auth.jwt())->>'role', '') <> 'service_role' AND current_user <> 'postgres' THEN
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
        WHEN cmd.command_type = 'send_message' AND m.admin_agent_draft_recipient IS NOT NULL THEN
          CASE
            WHEN m.scheduled_at IS NOT NULL AND m.status <> 'SENDING' THEN 'The scheduled message is no longer ready for dispatch.'
            WHEN NOT private.admin_agent_draft_recipient_current(m.admin_agent_draft_recipient,
              m.conversation_id,m.to_number_e164,'IMESSAGE')
              THEN 'The reviewed recipient changed or opted out. Review the recipient before sending.'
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
        OR (m.staff_retry_provider = 'IMESSAGE' AND m.status = 'QUEUED')
        OR (m.admin_agent_draft_recipient IS NOT NULL AND m.status = 'QUEUED'))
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
      WHEN u.command_type = 'send_message' AND (m.scheduled_at IS NOT NULL OR m.staff_retry_provider IS NOT NULL
        OR m.admin_agent_draft_recipient IS NOT NULL) THEN m.to_number_e164
      WHEN c.is_group_chat THEN c.group_chat_id
      ELSE COALESCE(ct.phone_e164, ct.email)
    END AS address
  ) recipient
  WHERE u.rejection IS NULL;
END;
$$;

-- The existing scheduler also picks up confirmed Agent Twilio texts when the
-- initial browser dispatch never reached Edge. The worker still claims each ID once.
create index messages_admin_agent_dispatch_due on public.messages (created_at,id)
  where status='QUEUED' and scheduled_at is null and admin_agent_draft_recipient is not null;

CREATE OR REPLACE FUNCTION private.dispatch_scheduled_admin_texts() RETURNS void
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
  WHERE (m.scheduled_at is not null OR m.admin_agent_draft_recipient is not null)
    AND m.status = 'SENDING'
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
    SELECT messages.id FROM public.messages
    WHERE (messages.status='SCHEDULED' AND messages.scheduled_at<=now())
      OR (messages.status='QUEUED' AND messages.scheduled_at is null
        AND messages.admin_agent_draft_recipient#>>'{senderRoute,provider}'='TWILIO')
    ORDER BY coalesce(messages.scheduled_at,messages.created_at), messages.id
    LIMIT 50
  ) AS due;
END;
$$;

-- Signed callbacks and synchronous acknowledgements share status ordering.
CREATE FUNCTION private.record_correlated_twilio_status(
  p_attempt text, p_message_id uuid, p_sid text, p_status text, p_from text DEFAULT NULL,
  p_messaging_service_sid text DEFAULT NULL, p_error_code integer DEFAULT NULL, p_error_message text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.messages;
  recorded boolean;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF nullif(p_sid, '') IS NULL OR p_status IS NULL OR p_status NOT IN ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'UNDELIVERED', 'FAILED') THEN
    RETURN false;
  END IF;
  IF p_attempt IN ('agent','scheduled') THEN
    SELECT * INTO previous FROM public.messages WHERE id=p_message_id FOR UPDATE;
  END IF;
  UPDATE public.messages m SET message_sid = p_sid,
    twilio_reported_sender_address = COALESCE(nullif(p_from, ''), m.twilio_reported_sender_address),
    messaging_service_sid = COALESCE(p_messaging_service_sid, m.messaging_service_sid),
    from_number_e164 = CASE WHEN p_attempt in ('agent','scheduled') AND p_from ~ '^\+[0-9]+$'
      THEN p_from ELSE m.from_number_e164 END,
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
  WHERE m.id=p_message_id AND (m.message_sid IS NULL OR m.message_sid=p_sid)
    AND ((p_attempt='staff' AND m.staff_retry_provider='TWILIO' AND m.staff_sms_claimed_at IS NOT NULL)
      OR (m.direction='OUTBOUND' AND m.staff_retry_provider IS NULL
        AND (m.message_sid=p_sid OR m.status IN ('SENDING','AMBIGUOUS'))
        AND ((p_attempt='agent' AND m.admin_agent_draft_recipient#>>'{senderRoute,provider}'='TWILIO')
          OR (p_attempt='scheduled' AND m.scheduled_at IS NOT NULL AND m.admin_agent_draft_recipient IS NULL))));
  recorded := FOUND;
  IF recorded AND p_attempt IN ('agent','scheduled') AND previous.message_sid IS NULL
      AND previous.sms_assignment_revision IS NOT NULL THEN
    UPDATE public.conversations SET assigned_staff_id=NULL
    WHERE id=previous.conversation_id AND assigned_staff_id=previous.created_by_staff_id
      AND assignment_revision=previous.sms_assignment_revision;
  END IF;
  RETURN recorded;
END;
$$;
REVOKE ALL ON FUNCTION private.record_correlated_twilio_status(text,uuid,text,text,text,text,integer,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.record_staff_sms_retry_status(
  p_message_id uuid, p_sid text, p_status text, p_from text DEFAULT NULL,
  p_messaging_service_sid text DEFAULT NULL, p_error_code integer DEFAULT NULL, p_error_message text DEFAULT NULL
) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT private.record_correlated_twilio_status('staff',p_message_id,p_sid,p_status,p_from,
    p_messaging_service_sid,p_error_code,p_error_message);
$$;

CREATE FUNCTION public.record_admin_agent_sms_status(
  p_message_id uuid, p_sid text, p_status text, p_from text DEFAULT NULL,
  p_messaging_service_sid text DEFAULT NULL, p_error_code integer DEFAULT NULL, p_error_message text DEFAULT NULL
) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT private.record_correlated_twilio_status('agent',p_message_id,p_sid,p_status,p_from,
    p_messaging_service_sid,p_error_code,p_error_message);
$$;
REVOKE ALL ON FUNCTION public.record_admin_agent_sms_status(uuid,text,text,text,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_admin_agent_sms_status(uuid,text,text,text,text,integer,text) TO service_role;

CREATE FUNCTION public.record_scheduled_sms_status(
  p_message_id uuid, p_sid text, p_status text, p_from text DEFAULT NULL,
  p_messaging_service_sid text DEFAULT NULL, p_error_code integer DEFAULT NULL, p_error_message text DEFAULT NULL
) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT private.record_correlated_twilio_status('scheduled',p_message_id,p_sid,p_status,p_from,
    p_messaging_service_sid,p_error_code,p_error_message);
$$;
REVOKE ALL ON FUNCTION public.record_scheduled_sms_status(uuid,text,text,text,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_scheduled_sms_status(uuid,text,text,text,text,integer,text) TO service_role;

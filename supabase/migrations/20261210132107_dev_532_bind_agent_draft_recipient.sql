-- An imported draft carries the reviewed contact and linked profile identity.
-- The operator still uses the ordinary queue and scheduler. Hold the contact
-- lock until its recipient has been verified and the message has been saved.
create function public.queue_admin_agent_draft_text(
  p_recipient jsonb, p_message jsonb, p_scheduled_at timestamptz default null,
  p_message_id uuid default gen_random_uuid(), p_attachments jsonb default '[]'
)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  creator_id uuid := public.current_staff_id();
  recipient public.contacts;
  sender_provider text;
  conversation_id uuid := (p_message->>'conversation_id')::uuid;
  destination text := p_message->>'to_number_e164';
  message_id uuid;
begin
  if creator_id is null or not (select public.is_adminstaff_active())
    or nullif((select auth.jwt())->>'client_id', '') is not null then
    raise exception 'Active AdminWeb Staff required' using errcode='42501';
  end if;

  select * into recipient from public.contacts
  where id=(p_recipient->>'contactId')::uuid and retired_at is null for share;
  if not found or jsonb_build_object('contactId',recipient.id,'studentId',recipient.student_id,
    'parentId',recipient.parent_id,'staffId',recipient.staff_id) is distinct from p_recipient then
    raise exception 'The recipient changed. Ask Alti Agent to prepare a fresh draft.' using errcode='PT409';
  end if;

  select sender.provider into sender_provider from public.conversations conversation
  join public.owned_numbers sender on sender.id=conversation.owned_number_id
  where conversation.id=conversation_id and conversation.contact_id=recipient.id and not conversation.is_group_chat
  for share of conversation, sender;
  if not found or (destination = recipient.phone_e164 or
    (sender_provider='IMESSAGE' and lower(destination)=lower(btrim(recipient.email)))) is not true then
    raise exception 'The recipient changed. Ask Alti Agent to prepare a fresh draft.' using errcode='PT409';
  end if;

  if p_scheduled_at is not null then
    return public.create_scheduled_admin_text(conversation_id,p_message->>'body',destination,p_scheduled_at,
      p_message->>'from_number_e164',p_attachments,(p_message->>'resent_from_message_id')::uuid,
      (p_message->>'onboarding_journey_id')::uuid,p_message->>'onboarding_purpose',p_message_id);
  end if;

  insert into public.messages (conversation_id, direction, status, body, from_number_e164,
    to_number_e164, created_by_staff_id, resent_from_message_id, onboarding_journey_id, onboarding_purpose)
  values (conversation_id,'OUTBOUND','QUEUED',p_message->>'body',p_message->>'from_number_e164',
    destination,creator_id,(p_message->>'resent_from_message_id')::uuid,
    (p_message->>'onboarding_journey_id')::uuid,p_message->>'onboarding_purpose')
  returning id into message_id;
  return message_id;
end;
$$;
revoke all on function public.queue_admin_agent_draft_text(jsonb,jsonb,timestamptz,uuid,jsonb) from public, anon;
grant execute on function public.queue_admin_agent_draft_text(jsonb,jsonb,timestamptz,uuid,jsonb) to authenticated;

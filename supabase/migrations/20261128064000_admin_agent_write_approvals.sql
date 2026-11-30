alter table public.admin_ai_chat_threads add column reasoning_effort text
  check (reasoning_effort in ('low', 'medium', 'high'));

create table public.admin_agent_write_tools (
  tool_name text primary key check (tool_name ~ '^(create|change)_admin_(task|issue|project|document|note|folder|template)$'),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid() references auth.users(id)
);
alter table public.admin_agent_write_tools enable row level security;
revoke all on public.admin_agent_write_tools from public, anon, authenticated;
grant select, insert, update on public.admin_agent_write_tools to authenticated;
create policy admin_agent_write_tool_settings on public.admin_agent_write_tools
  for all to authenticated
  using ((select public.is_adminstaff_active()) and nullif((select auth.jwt())->>'client_id','') is null)
  with check ((select public.is_adminstaff_active()) and nullif((select auth.jwt())->>'client_id','') is null and updated_by = (select auth.uid()));

create table public.admin_agent_write_proposals (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.admin_ai_chat_threads on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id text not null,
  tool_name text not null references public.admin_agent_write_tools,
  target_id uuid,
  target_revision bigint,
  properties jsonb not null check (jsonb_typeof(properties) = 'object' and octet_length(properties::text) <= 20000),
  previous_values jsonb not null default '{}'::jsonb,
  state text not null default 'pending' check (state in ('pending','applied','declined','expired','failed')),
  result_id uuid,
  failure text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  decided_at timestamptz
);
create unique index admin_agent_one_pending_write on public.admin_agent_write_proposals (thread_id) where state='pending';
create index admin_agent_write_history on public.admin_agent_write_proposals (thread_id, created_at desc);
alter table public.admin_agent_write_proposals enable row level security;
revoke all on public.admin_agent_write_proposals from public, anon, authenticated;
grant select on public.admin_agent_write_proposals to authenticated;
create policy admin_agent_write_proposal_owner on public.admin_agent_write_proposals
  for select to authenticated using (
    user_id = (select auth.uid()) and (select public.is_adminstaff_active())
    and nullif((select auth.jwt())->>'client_id','') is null
  );

create function public.propose_admin_agent_write(
  p_thread uuid, p_message text, p_tool text, p_target uuid, p_revision bigint,
  p_properties jsonb, p_messages jsonb, p_first_message text, p_expected_updated_at timestamptz,
  p_model uuid, p_reasoning text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_thread public.admin_ai_chat_threads;
  v_id uuid;
  v_kind text;
  v_record jsonb;
  v_previous jsonb := '{}'::jsonb;
begin
  perform admin_operations.assert_actor();
  if nullif((select auth.jwt())->>'client_id','') is not null then raise exception 'Staff browser access required' using errcode='42501'; end if;
  v_kind := regexp_replace(p_tool, '^(create|change)_admin_', '');
  if (p_tool like 'create_%' and (p_target is not null or p_revision is not null))
    or (p_tool like 'change_%' and (p_target is null or p_revision is null)) then
    raise exception 'Invalid write target' using errcode='22023';
  end if;

  select * into v_thread from public.admin_ai_chat_threads where id=p_thread for update;
  if found then
    if v_thread.user_id<>(select auth.uid()) or v_thread.archived_at is not null
       or v_thread.updated_at is distinct from p_expected_updated_at then
      raise exception 'Conversation changed' using errcode='40001';
    end if;
    update public.admin_ai_chat_threads
    set messages=p_messages, model_profile_id=coalesce(model_profile_id,p_model), updated_at=clock_timestamp()
    where id=p_thread;
  elsif p_expected_updated_at is not null then
    raise exception 'Conversation changed' using errcode='40001';
  else
    insert into public.admin_ai_chat_threads(id, user_id, title, first_message, messages, model_profile_id, reasoning_effort)
    values(p_thread, (select auth.uid()), left(trim(p_first_message),100),p_first_message,p_messages,p_model,p_reasoning);
  end if;
  perform 1 from public.admin_agent_write_tools where tool_name=p_tool and enabled for share;
  if not found then raise exception 'Agent write tool disabled' using errcode='42501'; end if;
  if p_target is not null then
    v_record := public.admin_work_item_read(v_kind,p_target);
    if (v_record->>'revision')::bigint is distinct from p_revision then
      raise exception 'Work item changed' using errcode='40001';
    end if;
    select coalesce(jsonb_object_agg(field, (v_record->'record')->field),'{}')
    into v_previous from jsonb_object_keys(p_properties) as fields(field);
  end if;

  update public.admin_agent_write_proposals set state='expired',decided_at=now()
    where thread_id=p_thread and state='pending' and expires_at<=now();
  insert into public.admin_agent_write_proposals(thread_id,user_id,message_id,tool_name,target_id,target_revision,properties,previous_values)
  values(p_thread,(select auth.uid()),p_message,p_tool,p_target,p_revision,p_properties,v_previous)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.propose_admin_agent_write(uuid,text,text,uuid,bigint,jsonb,jsonb,text,timestamptz,uuid,text) from public, anon;
grant execute on function public.propose_admin_agent_write(uuid,text,text,uuid,bigint,jsonb,jsonb,text,timestamptz,uuid,text) to authenticated;

create function public.decide_admin_agent_write(p_id uuid, p_thread uuid, p_approve boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_proposal public.admin_agent_write_proposals;
  v_result jsonb;
  v_state text;
  v_failure text;
begin
  perform admin_operations.assert_actor();
  if nullif((select auth.jwt())->>'client_id','') is not null then raise exception 'Staff browser access required' using errcode='42501'; end if;
  -- The same lock order is used for creating proposals and deciding them.
  perform 1 from public.admin_ai_chat_threads where id=p_thread and user_id=(select auth.uid()) and archived_at is null for update;
  if not found then raise exception 'Conversation unavailable' using errcode='42501'; end if;
  select * into v_proposal from public.admin_agent_write_proposals
    where id=p_id and thread_id=p_thread and user_id=(select auth.uid()) for update;
  if not found then raise exception 'Proposal unavailable' using errcode='42501'; end if;
  if v_proposal.state<>'pending' then return v_proposal.state; end if;
  if p_approve is distinct from true then
    v_state := 'declined';
  elsif v_proposal.expires_at<=now() then
    v_state := 'expired';
  else
    perform 1 from public.admin_agent_write_tools where tool_name=v_proposal.tool_name and enabled for share;
    if not found then
      v_state := 'failed';
      v_failure := 'This Agent write tool is disabled.';
    else
      begin
        v_result := public.admin_work_item_change(
          regexp_replace(v_proposal.tool_name,'^(create|change)_admin_',''),
          v_proposal.target_id, v_proposal.target_revision,
          'agent-approval:'||v_proposal.id::text, v_proposal.properties
        );
        v_state := 'applied';
      exception
        when sqlstate 'PT409' or serialization_failure or lock_not_available then
          v_state := 'failed';
          v_failure := 'The record changed or is being edited. Request a fresh proposal.';
        when check_violation or foreign_key_violation or invalid_parameter_value or no_data_found or unique_violation then
          v_state := 'failed';
          v_failure := 'The proposed change is no longer valid. Request a fresh proposal.';
      end;
    end if;
  end if;
  update public.admin_agent_write_proposals
    set state=v_state, failure=v_failure, decided_at=clock_timestamp(),
        result_id=case when v_state='applied' then (v_result->'record'->>'id')::uuid end
    where id=p_id;
  return v_state;
end $$;
revoke all on function public.decide_admin_agent_write(uuid,uuid,boolean) from public, anon;
grant execute on function public.decide_admin_agent_write(uuid,uuid,boolean) to authenticated;

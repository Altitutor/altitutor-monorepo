alter table public.admin_ai_chat_threads add column pinned_at timestamptz;

-- Stamp activity and work-item history inside the approved mutation transaction.
-- Staff IDs are preserved so the approving staff member remains auditable.
create function private.attribute_admin_agent_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('app.admin_agent_write', true) = 'true' then
    new.payload := new.payload || jsonb_build_object('admin_agent', true);
  end if;
  return new;
end $$;
revoke all on function private.attribute_admin_agent_event() from public, anon, authenticated;
create trigger attribute_admin_agent_domain_event
  before insert on public.domain_events for each row execute function private.attribute_admin_agent_event();

create function private.attribute_admin_agent_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('app.admin_agent_write', true) = 'true' then
    new.client_id := 'admin-agent';
  end if;
  return new;
end $$;
revoke all on function private.attribute_admin_agent_change() from public, anon, authenticated;
create trigger attribute_admin_agent_work_item_change
  before insert on admin_operations.changes for each row execute function private.attribute_admin_agent_change();

create or replace function public.decide_admin_agent_write(p_id uuid, p_thread uuid, p_approve boolean)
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
        perform set_config('app.admin_agent_write', 'true', true);
        v_result := public.admin_work_item_change(
          regexp_replace(v_proposal.tool_name,'^(create|change)_admin_',''),
          v_proposal.target_id, v_proposal.target_revision,
          'agent-approval:'||v_proposal.id::text, v_proposal.properties
        );
        perform set_config('app.admin_agent_write', '', true);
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

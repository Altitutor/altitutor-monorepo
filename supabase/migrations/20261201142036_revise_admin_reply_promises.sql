-- A single outbound reply can refer to several different students or sessions.
alter table public.admin_quick_reply_follow_through
  drop constraint admin_quick_reply_follow_through_pkey,
  add primary key (scope_hash, source_id, student_id, session_id, kind);

-- Serialize corrections for the same student and original session. An edited
-- promise supersedes the prior anchor only after a newer sent source is known.
create function public.record_admin_reply_promise(p_promise jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  proposal public.admin_quick_reply_follow_through%rowtype;
  current_promise public.admin_quick_reply_follow_through%rowtype;
begin
  proposal := jsonb_populate_record(null::public.admin_quick_reply_follow_through, p_promise);
  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws(':', proposal.scope_hash, proposal.student_id, proposal.session_id, proposal.kind), 0
  ));

  if exists (
    select 1 from public.admin_quick_reply_follow_through
    where scope_hash = proposal.scope_hash and source_id = proposal.source_id
      and student_id = proposal.student_id and session_id = proposal.session_id and kind = proposal.kind
  ) then
    return;
  end if;

  select * into current_promise from public.admin_quick_reply_follow_through
  where scope_hash = proposal.scope_hash and student_id = proposal.student_id
    and session_id = proposal.session_id and kind = proposal.kind and closed_at is null;

  if found then
    if proposal.source_at <= current_promise.source_at
       or ((proposal.promised_at is null or proposal.promised_at is not distinct from current_promise.promised_at)
           and (proposal.promised_class is null or proposal.promised_class is not distinct from current_promise.promised_class)) then
      return;
    end if;

    update public.admin_quick_reply_follow_through set closed_at = now()
    where scope_hash = current_promise.scope_hash and source_id = current_promise.source_id
      and student_id = current_promise.student_id and session_id = current_promise.session_id and kind = current_promise.kind;

    -- A correction can change only one detail of the original commitment.
    proposal.promised_at := coalesce(proposal.promised_at, current_promise.promised_at);
    proposal.promised_class := coalesce(proposal.promised_class, current_promise.promised_class);
  end if;

  insert into public.admin_quick_reply_follow_through
    (scope_hash, source_id, source_at, recipient_hash, sender_id, student_id, session_id, kind, promised_at, promised_class)
  values
    (proposal.scope_hash, proposal.source_id, proposal.source_at, proposal.recipient_hash,
     proposal.sender_id, proposal.student_id, proposal.session_id, proposal.kind, proposal.promised_at, proposal.promised_class);
end;
$$;

revoke all on function public.record_admin_reply_promise(jsonb) from public, anon, authenticated;
grant execute on function public.record_admin_reply_promise(jsonb) to service_role;

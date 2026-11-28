alter table public.admin_ai_chat_threads
  add column archived_at timestamptz,
  add column first_message text check (char_length(first_message) <= 4000),
  add column model_profile_id uuid references public.ucat_ai_generation_model_profiles(id) on delete set null;

update public.admin_ai_chat_threads
set first_message = left(coalesce(messages #>> '{0,parts,0,text}', title), 4000)
where left(coalesce(messages #>> '{0,parts,0,text}', title), 100) = title;

create index admin_ai_chat_threads_archived_idx
on public.admin_ai_chat_threads (archived_at)
where archived_at is not null;

create policy admin_ai_chat_threads_delete_archived
on public.admin_ai_chat_threads as restrictive
for delete to authenticated
using (archived_at is not null);

create function private.prune_admin_agent_chat_archive()
returns void
language sql
security invoker
set search_path = ''
as $function$
  delete from public.admin_ai_chat_threads
  where archived_at <= now() - interval '30 days';
$function$;

revoke all on function private.prune_admin_agent_chat_archive()
from public, anon, authenticated, service_role;

do $schedule$
begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'prune-admin-agent-chat-archive',
      '24 * * * *',
      'select private.prune_admin_agent_chat_archive()'
    );
  end if;
end;
$schedule$;

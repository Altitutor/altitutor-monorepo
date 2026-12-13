create table public.admin_quick_reply_settings (
  id boolean primary key default true check (id),
  revision uuid not null default gen_random_uuid(),
  enabled boolean not null default true,
  default_model text not null default 'gpt-6-luna' check (default_model in ('gpt-6-luna', 'gpt-6.1-terra')),
  mail_enabled boolean not null default true,
  mail_model text check (mail_model in ('gpt-6-luna', 'gpt-6.1-terra')),
  messages_enabled boolean not null default true,
  messages_model text check (messages_model in ('gpt-6-luna', 'gpt-6.1-terra'))
);

insert into public.admin_quick_reply_settings default values;

create function private.bump_admin_quick_reply_settings_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := gen_random_uuid();
  return new;
end;
$$;
revoke all on function private.bump_admin_quick_reply_settings_revision() from public, anon, authenticated;

create trigger admin_quick_reply_settings_revision
before update on public.admin_quick_reply_settings
for each row execute function private.bump_admin_quick_reply_settings_revision();

alter table public.admin_quick_reply_settings enable row level security;
revoke all on public.admin_quick_reply_settings from public, anon, authenticated;
grant select, update on public.admin_quick_reply_settings to authenticated;

create policy admin_quick_reply_settings_read on public.admin_quick_reply_settings
for select to authenticated
using ((select public.is_adminstaff_active()) and nullif((select auth.jwt())->>'client_id', '') is null);

create policy admin_quick_reply_settings_update on public.admin_quick_reply_settings
for update to authenticated
using ((select public.is_adminstaff_active()) and nullif((select auth.jwt())->>'client_id', '') is null)
with check ((select public.is_adminstaff_active()) and nullif((select auth.jwt())->>'client_id', '') is null);

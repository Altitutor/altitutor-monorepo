-- Gate and deduplicate billable suggestions across app instances.
create table public.admin_quick_reply_generations (
  id uuid primary key default gen_random_uuid(),
  input_hash text not null,
  scope_hash text not null,
  started_at timestamptz not null default now(),
  outcome jsonb,
  finished_at timestamptz,
  constraint admin_quick_reply_hash_lengths
    check (length(input_hash) = 64 and length(scope_hash) = 64)
);

create index admin_quick_reply_generations_input
  on public.admin_quick_reply_generations (input_hash, started_at desc);
create index admin_quick_reply_generations_scope
  on public.admin_quick_reply_generations (scope_hash, started_at desc);
create index admin_quick_reply_generations_started
  on public.admin_quick_reply_generations (started_at);

alter table public.admin_quick_reply_generations enable row level security;
revoke all on public.admin_quick_reply_generations from public, anon, authenticated;
grant select, insert, update, delete on public.admin_quick_reply_generations to service_role;

create function public.reserve_admin_quick_reply(p_input_hash text, p_scope_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous public.admin_quick_reply_generations%rowtype;
  reservation uuid;
  moment timestamptz := now();
begin
  perform pg_advisory_xact_lock(94315, 157);
  select * into previous
  from public.admin_quick_reply_generations
  where input_hash = p_input_hash
  order by started_at desc
  limit 1;

  if previous.outcome is not null and previous.started_at > moment - interval '1 day' then
    return jsonb_build_object('status', 'cached', 'outcome', previous.outcome);
  end if;
  if previous.finished_at is null and previous.started_at > moment - interval '20 seconds' then
    return jsonb_build_object('status', 'pending', 'id', previous.id);
  end if;
  if previous.finished_at is not null and previous.started_at > moment - interval '1 minute' then
    return jsonb_build_object('status', 'limited');
  end if;

  -- Keep a hard request ceiling independent of provider billing propagation.
  if (select count(*) from public.admin_quick_reply_generations
      where started_at >= date_trunc('month', moment, 'UTC')) >= 10000
     or (select count(*) from public.admin_quick_reply_generations
         where scope_hash = p_scope_hash and started_at > moment - interval '1 hour') >= 12 then
    return jsonb_build_object('status', 'limited');
  end if;

  delete from public.admin_quick_reply_generations where started_at < moment - interval '35 days';
  update public.admin_quick_reply_generations set outcome = null
    where outcome is not null and started_at < moment - interval '1 day';

  insert into public.admin_quick_reply_generations (input_hash, scope_hash)
    values (p_input_hash, p_scope_hash) returning id into reservation;
  return jsonb_build_object('status', 'reserved', 'id', reservation);
end;
$$;

revoke all on function public.reserve_admin_quick_reply(text, text) from public, anon, authenticated;
grant execute on function public.reserve_admin_quick_reply(text, text) to service_role;

-- Remove cached draft text even when nobody opens another eligible thread.
do $schedule$
begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'prune-admin-quick-reply-generations',
      '36 * * * *',
      $prune$
        delete from public.admin_quick_reply_generations where started_at < now() - interval '35 days';
        update public.admin_quick_reply_generations set outcome = null
          where outcome is not null and started_at < now() - interval '1 day';
      $prune$
    );
  end if;
end;
$schedule$;

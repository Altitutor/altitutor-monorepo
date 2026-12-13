-- Published Forms share their canonical responses with Files through a read-only table.
create index form_responses_active_form_submitted_idx
  on public.form_responses (form_id, submitted_at desc, id desc) where deleted_at is null;

create function public.workspace_form_response_columns(p_form_id uuid)
returns table (id text, label text)
language sql stable security invoker set search_path = '' as $$
  with questions as (
    select entry.block ->> 'id' as id, entry.block ->> 'title' as label, v.version_number, entry.position
    from public.form_versions v
    cross join lateral jsonb_array_elements(v.blocks) with ordinality as entry(block, position)
    where v.form_id = p_form_id
      and (select public.is_adminstaff_active())
      and entry.block ->> 'type' in ('single_choice', 'multi_select', 'short_text', 'long_text', 'number')
      and nullif(entry.block ->> 'id', '') is not null
  ), ordered as (
    select *, row_number() over (partition by id order by version_number desc, position) as latest,
      first_value(version_number) over (partition by id order by version_number, position) as first_version,
      first_value(position) over (partition by id order by version_number, position) as first_position
    from questions
  )
  select ordered.id, coalesce(nullif(ordered.label, ''), 'Untitled question')
  from ordered where latest = 1
  order by first_version, first_position, ordered.id;
$$;
revoke all on function public.workspace_form_response_columns(uuid) from public, anon, authenticated;
grant execute on function public.workspace_form_response_columns(uuid) to authenticated;

create function workspace_database_data.broadcast_form_response_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform realtime.send('{}'::jsonb, 'changed', 'workspace-form-responses:' || old.form_id, true);
  else
    perform realtime.send('{}'::jsonb, 'changed', 'workspace-form-responses:' || new.form_id, true);
    if tg_op = 'UPDATE' and old.form_id is distinct from new.form_id then
      perform realtime.send('{}'::jsonb, 'changed', 'workspace-form-responses:' || old.form_id, true);
    end if;
  end if;
  return null;
end;
$$;
revoke all on function workspace_database_data.broadcast_form_response_change() from public, anon, authenticated;

create trigger workspace_form_response_changed
  after insert or update or delete on public.form_responses
  for each row execute function workspace_database_data.broadcast_form_response_change();

create policy workspace_form_response_broadcast_select on realtime.messages for select to authenticated
  using (
    extension = 'broadcast' and topic = (select realtime.topic())
    and (select public.is_adminstaff_active())
    and case when (select realtime.topic()) ~ '^workspace-form-responses:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then exists (
        select 1 from public.forms f
        where f.id = substring((select realtime.topic()) from length('workspace-form-responses:') + 1)::uuid
          and f.latest_published_version_id is not null
      ) else false end
  );

create or replace view public.vadmin_workspace_items with (security_invoker = true) as
select 'file'::text as kind, f.id, f.filename as name, f.folder_id,
  f.created_at, f.updated_at, f.deleted_at, f.mimetype, f.size_bytes,
  to_tsvector('english', concat_ws(' ', f.filename, regexp_replace(f.filename, '[^[:alnum:]]+', ' ', 'g'), (
    select string_agg(concat_ws(' ', topic.code, topic.name), ' ')
    from (
      select topic_id from public.workspace_file_topics where file_id = f.id
      union select topic_id from public.topics_files where file_id = f.id
    ) linked
    join public.topics topic on topic.id = linked.topic_id
    where topic.deleted_at is null
  ))) as search_vector,
  false as is_agent_skill
from public.vadmin_workspace_files f
union all
select 'document'::text, d.id, d.title, d.folder_id,
  d.created_at, d.updated_at, d.deleted_at, null::text, null::integer, d.search_vector,
  exists (select 1 from public.workspace_skill_revisions s where s.document_id = d.id and s.revoked_at is null)
from public.notes_documents d
where (select public.is_adminstaff_active())
union all
select 'database'::text, d.id, d.name, d.folder_id,
  d.created_at, d.updated_at, d.deleted_at, null::text, null::integer,
  to_tsvector('english', d.name), false
from public.workspace_databases d
union all
select 'form-responses'::text, frm.id, frm.name || ' responses', null::uuid,
  frm.created_at, frm.updated_at, null::timestamptz, null::text, null::integer,
  to_tsvector('english', frm.name || ' form responses'), false
from public.forms frm
where frm.latest_published_version_id is not null and (select public.is_adminstaff_active());

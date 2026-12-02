-- DEV-546 and DEV-547 use a single caller-scoped Files catalog.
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
select 'workbook'::text, w.id, w.title, w.folder_id,
  w.created_at, w.updated_at, w.deleted_at, null::text, null::integer,
  to_tsvector('english', w.title), false
from public.workspace_workbooks w
union all
select 'form-responses'::text, frm.id, frm.name || ' responses', null::uuid,
  frm.created_at, frm.updated_at, null::timestamptz, null::text, null::integer,
  to_tsvector('english', frm.name || ' form responses'), false
from public.forms frm
where frm.latest_published_version_id is not null and (select public.is_adminstaff_active());

-- Keep question columns stable across Form versions. Each row displays its
-- own published wording when it differs from the catalog heading.
create or replace function public.workspace_form_response_columns(p_form_id uuid)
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
  ), first_questions as (
    select distinct on (id) id, label, version_number, position
    from questions
    order by id, version_number, position
  )
  select q.id, coalesce(nullif(q.label, ''), 'Untitled question')
  from first_questions q
  order by q.version_number, q.position, q.id;
$$;

-- The Files list must invalidate when a colleague publishes or renames a Form.
-- The existing active AdminStaff RLS policy controls Realtime delivery.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'forms'
  ) then
    alter publication supabase_realtime add table public.forms;
  end if;
end;
$$;

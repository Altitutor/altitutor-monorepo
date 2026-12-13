-- A generated Form responses table has its own Files visibility. The Form, its
-- versions, and its submissions retain their independent lifecycle.
create table public.workspace_form_response_trash (
  form_id uuid primary key references public.forms(id) on delete cascade,
  deleted_at timestamptz not null default now(),
  deleted_by uuid not null references public.staff(id)
);
alter table public.workspace_form_response_trash enable row level security;
create policy workspace_form_response_trash_admin_read on public.workspace_form_response_trash
  for select to authenticated using ((select public.is_adminstaff_active()));
revoke all on public.workspace_form_response_trash from public, anon, authenticated;
grant select on public.workspace_form_response_trash to authenticated;
grant select, insert, delete on public.workspace_form_response_trash to service_role;

create or replace view public.vadmin_workspace_items with (security_invoker = true) as
select 'file'::text as kind, f.id, f.filename as name, f.folder_id,
  f.created_at, f.updated_at, f.deleted_at, f.mimetype, f.size_bytes,
  to_tsvector('english', concat_ws(' ', f.filename, regexp_replace(f.filename, '[^[:alnum:]]+', ' ', 'g'), linked.search_text)) as search_vector,
  false as is_agent_skill,
  linked.ids as topic_ids,
  linked.labels as topic_labels,
  (f.storage_provider = 'supabase' and f.bucket is not null and f.storage_path is not null) as has_stored_asset,
  not exists (select 1 from public.topics_files tf where tf.file_id = f.id) as can_trash
from public.vadmin_workspace_files f
cross join lateral (
  select coalesce(array_agg(t.id order by t.name, t.id), '{}'::uuid[]) as ids,
    coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name, t.id), '[]'::jsonb) as labels,
    string_agg(concat_ws(' ', t.code, t.name), ' ') as search_text
  from (
    select topic_id from public.workspace_file_topics where file_id = f.id
    union select topic_id from public.topics_files where file_id = f.id
  ) selected
  join public.topics t on t.id = selected.topic_id
  where t.deleted_at is null
) linked
union all
select 'document'::text, d.id, d.title, d.folder_id,
  d.created_at, d.updated_at, d.deleted_at, null::text, null::integer, d.search_vector,
  exists (select 1 from public.workspace_skill_revisions s where s.document_id = d.id and s.revoked_at is null),
  '{}'::uuid[], '[]'::jsonb, false, true
from public.notes_documents d
where (select public.is_adminstaff_active())
union all
select 'database'::text, d.id, d.name, d.folder_id,
  d.created_at, d.updated_at, d.deleted_at, null::text, null::integer,
  to_tsvector('english', d.name), false, '{}'::uuid[], '[]'::jsonb, false, true
from public.workspace_databases d
union all
select 'workbook'::text, w.id, w.title, w.folder_id,
  w.created_at, w.updated_at, w.deleted_at, null::text, null::integer,
  to_tsvector('english', w.title), false, '{}'::uuid[], '[]'::jsonb, false, true
from public.workspace_workbooks w
union all
select 'form-responses'::text, frm.id, frm.name || ' responses', null::uuid,
  frm.created_at, frm.updated_at, trash.deleted_at, null::text, null::integer,
  to_tsvector('english', frm.name || ' form responses'), false, '{}'::uuid[], '[]'::jsonb, false, true
from public.forms frm
left join public.workspace_form_response_trash trash on trash.form_id = frm.id
where frm.latest_published_version_id is not null and (select public.is_adminstaff_active());

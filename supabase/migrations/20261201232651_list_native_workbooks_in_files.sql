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
select 'workbook'::text, w.id, w.title, w.folder_id,
  w.created_at, w.updated_at, w.deleted_at, null::text, null::integer,
  to_tsvector('english', w.title), false
from public.workspace_workbooks w;

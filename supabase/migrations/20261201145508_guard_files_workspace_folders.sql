-- Folder retirement and file placement share the active folder's row lock.
create function public.guard_workspace_file_folder()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.folder_id is not null then
    perform 1 from public.notes_folders where id = new.folder_id and deleted_at is null for no key update;
    if not found then raise exception 'Folder is no longer available' using errcode = '23514'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_workspace_file_folder() from public, anon, authenticated;
create trigger guard_workspace_file_folder
before insert or update of folder_id on public.workspace_files
for each row execute function public.guard_workspace_file_folder();

create function public.guard_workspace_folder_retirement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.workspace_files where folder_id = old.id and ready_at is not null) then
    raise exception 'Folder contains files' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_workspace_folder_retirement() from public, anon, authenticated;
create trigger guard_workspace_folder_retirement
before update of deleted_at on public.notes_folders
for each row when (old.deleted_at is null and new.deleted_at is not null)
execute function public.guard_workspace_folder_retirement();

-- An interrupted request never blocks retiring an otherwise empty folder.
-- Completed bytes are recoverable at the Files root if the reservation's folder has gone.
create or replace function public.finish_workspace_file(p_id uuid, p_staff_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  upload record;
  destination uuid;
begin
  select f.storage_path, f.bucket, f.size_bytes, w.ready_at, w.folder_id into upload
  from public.files f join public.workspace_files w on w.file_id = f.id
  where f.id = p_id and f.created_by = p_staff_id and w.managed_upload
  for update of w;
  if not found then raise exception 'Upload not found' using errcode = 'P0002'; end if;
  if upload.ready_at is not null then return; end if;
  if not exists (
    select 1 from storage.objects o where o.bucket_id = upload.bucket and o.name = upload.storage_path
      and o.metadata ->> 'size' = upload.size_bytes::text
  ) then
    raise exception 'Upload has not completed' using errcode = '23514';
  end if;
  select id into destination from public.notes_folders
    where id = upload.folder_id and deleted_at is null for no key update;
  update public.workspace_files set ready_at = now(), folder_id = destination where file_id = p_id;
  update public.files set deleted_at = null where id = p_id;
end;
$$;

-- Tokenize words in filenames containing extensions, dashes, and underscores.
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
where (select public.is_adminstaff_active());

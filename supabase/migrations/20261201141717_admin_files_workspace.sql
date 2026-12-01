-- Files keeps uploaded bytes in a private bucket and uses the same folders as Documents.
insert into storage.buckets (id, name, public, file_size_limit)
values ('admin-workspace-files', 'admin-workspace-files', false, 52428800);

create table public.workspace_files (
  file_id uuid primary key references public.files(id) on delete cascade,
  folder_id uuid references public.notes_folders(id) on delete set null,
  ready_at timestamptz,
  managed_upload boolean not null default false
);
create index workspace_files_folder_idx on public.workspace_files(folder_id);

create table public.workspace_file_topics (
  file_id uuid not null references public.files(id) on delete cascade,
  topic_id uuid not null references public.topics(id) on delete cascade,
  primary key (file_id, topic_id)
);
create index workspace_file_topics_topic_idx on public.workspace_file_topics(topic_id);

alter table public.workspace_files enable row level security;
alter table public.workspace_file_topics enable row level security;
create policy workspace_files_admin_read on public.workspace_files
  for select to authenticated using ((select public.is_adminstaff_active()));
create policy workspace_file_topics_admin_read on public.workspace_file_topics
  for select to authenticated using ((select public.is_adminstaff_active()));
revoke all on public.workspace_files, public.workspace_file_topics from public, anon, authenticated;
grant select on public.workspace_files, public.workspace_file_topics to authenticated;
grant select, insert, update, delete on public.workspace_files, public.workspace_file_topics to service_role;

-- Published catalog files retain their workspace identity even when their last
-- teaching relationship is removed.
insert into public.workspace_files (file_id, ready_at)
select f.id, coalesce(f.created_at, now())
from public.files f
where f.deleted_at is null and (f.bucket = 'resources' or f.storage_provider = 'external')
  and exists (select 1 from public.topics_files tf where tf.file_id = f.id);

create function public.register_workspace_catalog_file()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  resource public.files;
begin
  select * into resource from public.files where id = new.file_id for update;
  if resource.deleted_at is not null then
    raise exception 'Restore the file before linking it to a topic' using errcode = '23514';
  end if;
  if resource.bucket = 'resources' or resource.storage_provider = 'external' then
    insert into public.workspace_files (file_id, ready_at) values (new.file_id, now())
    on conflict (file_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.register_workspace_catalog_file() from public, anon, authenticated;
create trigger register_workspace_catalog_file
before insert or update of file_id on public.topics_files
for each row execute function public.register_workspace_catalog_file();

-- Keep the legacy predicate for files with a separate lifecycle, such as Subject
-- covers. Registered catalog resources follow their current teaching links.
create or replace function public.can_tutor_read_file(file_path text)
returns boolean language plpgsql security definer stable set search_path = '' as $$
declare
  subject_id uuid;
  path_parts text[] := string_to_array(file_path, '/');
begin
  if exists (
    select 1 from public.workspace_files w join public.files f on f.id = w.file_id
    where f.bucket = 'resources' and f.storage_path = file_path
  ) then
    return exists (
      select 1 from public.workspace_files w
      join public.files f on f.id = w.file_id
      join public.topics_files tf on tf.file_id = f.id
      join public.topics t on t.id = tf.topic_id
      where f.bucket = 'resources' and f.storage_path = file_path
        and f.deleted_at is null and t.deleted_at is null
        and public.can_tutor_access_subject(t.subject_id)
    );
  end if;
  if coalesce(array_length(path_parts, 1), 0) < 2 then return false; end if;
  begin
    subject_id := path_parts[1]::uuid;
  exception when invalid_text_representation then
    return false;
  end;
  return exists (select 1 from public.files where storage_path = file_path and deleted_at is null)
    and public.can_tutor_access_subject(subject_id);
end;
$$;
comment on function public.can_tutor_read_file(text) is
  'Authorizes current teaching links for registered resources and the subject path for separate legacy sources.';

create function public.set_workspace_file_trash(p_id uuid, p_trash boolean)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.files f join public.workspace_files w on w.file_id = f.id
    where f.id = p_id and w.ready_at is not null for update of f;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  if p_trash and exists (select 1 from public.topics_files where file_id = p_id) then
    raise exception 'Remove teaching links first' using errcode = '23514';
  end if;
  update public.files set deleted_at = case when p_trash then coalesce(deleted_at, now()) end where id = p_id;
end;
$$;
revoke all on function public.set_workspace_file_trash(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_workspace_file_trash(uuid, boolean) to service_role;

-- Existing published resources have stable Files IDs too. Do not list records owned
-- by attachment, teaching-artifact, or other file lifecycles.
create view public.vadmin_workspace_files with (security_invoker = true) as
select f.id, f.filename, f.mimetype, f.size_bytes, f.created_at, f.updated_at, f.deleted_at,
  f.bucket, f.storage_path, f.storage_provider, f.external_url, w.folder_id,
  coalesce(w.managed_upload, false) as managed_upload,
  exists (
    select 1 from public.topics_files tf join public.topics t on t.id = tf.topic_id
    where tf.file_id = f.id and t.deleted_at is null
  ) as teaching_resource
from public.files f
join public.workspace_files w on w.file_id = f.id
where ((select public.is_adminstaff_active()) or current_user = 'service_role')
  and w.ready_at is not null;
revoke all on public.vadmin_workspace_files from public, anon, authenticated;
grant select on public.vadmin_workspace_files to authenticated, service_role;

-- Replaying the same request keeps the same ID, storage key, and folder.
-- The file can be discovered or printed only after the matching stored object exists.
create function public.reserve_workspace_file(
  p_id uuid, p_staff_id uuid, p_name text, p_mime text, p_size integer, p_folder_id uuid default null
) returns void language plpgsql set search_path = '' as $$
begin
  insert into public.files (id, created_by, filename, mimetype, size_bytes, bucket, storage_path, deleted_at)
  values (p_id, p_staff_id, p_name, p_mime, p_size, 'admin-workspace-files', p_id || '/original', now())
  on conflict (id) do nothing;

  if found then
    insert into public.workspace_files (file_id, folder_id, managed_upload)
    values (p_id, p_folder_id, true);
  elsif not exists (
    select 1 from public.files f join public.workspace_files w on w.file_id = f.id
    where f.id = p_id and f.created_by = p_staff_id and w.managed_upload
      and (w.ready_at is not null or (
        f.filename = p_name and f.mimetype = p_mime and f.size_bytes = p_size
        and w.folder_id is not distinct from p_folder_id
      ))
  ) then
    raise exception 'Upload request conflicts with an existing file' using errcode = '23505';
  end if;
end;
$$;

create function public.finish_workspace_file(p_id uuid, p_staff_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  upload record;
begin
  select f.storage_path, f.bucket, f.size_bytes, w.ready_at into upload
  from public.files f join public.workspace_files w on w.file_id = f.id
  where f.id = p_id and f.created_by = p_staff_id and w.managed_upload
  for update of w;
  if not found then
    raise exception 'Upload not found' using errcode = 'P0002';
  end if;
  if upload.ready_at is not null then
    return;
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = upload.bucket and o.name = upload.storage_path
      and o.metadata ->> 'size' = upload.size_bytes::text
  ) then
    raise exception 'Upload has not completed' using errcode = '23514';
  end if;
  update public.workspace_files set ready_at = now() where file_id = p_id;
  update public.files set deleted_at = null where id = p_id;
end;
$$;

revoke all on function public.reserve_workspace_file(uuid, uuid, text, text, integer, uuid) from public, anon, authenticated;
revoke all on function public.finish_workspace_file(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_workspace_file(uuid, uuid, text, text, integer, uuid) to service_role;
grant execute on function public.finish_workspace_file(uuid, uuid) to service_role;

create table public.workspace_skill_revisions (
  id uuid primary key,
  document_id uuid not null references public.notes_documents(id) on delete cascade,
  document_revision bigint not null,
  title text not null,
  description text not null check (length(btrim(description)) between 1 and 300),
  content jsonb not null,
  approved_at timestamptz not null default now(),
  approved_by uuid not null references public.staff(id),
  revoked_at timestamptz
);
create unique index workspace_skill_current_idx on public.workspace_skill_revisions(document_id)
  where revoked_at is null;

alter table public.workspace_skill_revisions enable row level security;
create policy workspace_skill_revisions_admin_read on public.workspace_skill_revisions
  for select to authenticated using (
    (select public.is_adminstaff_active())
    and (nullif((select auth.jwt()) ->> 'client_id', '') is null or (select public.has_admin_mcp_access()))
    and revoked_at is null
    and exists (select 1 from public.notes_documents d where d.id = document_id and d.deleted_at is null)
  );
revoke all on public.workspace_skill_revisions from public, anon, authenticated;
grant select on public.workspace_skill_revisions to authenticated;
grant select, insert, update on public.workspace_skill_revisions to service_role;

create function public.publish_workspace_skill(
  p_id uuid, p_document_id uuid, p_expected_revision bigint, p_description text, p_staff_id uuid,
  p_expected_skill_id uuid default null
) returns void language plpgsql set search_path = '' as $$
declare
  document public.notes_documents;
  current_skill_id uuid;
begin
  select * into document from public.notes_documents
    where id = p_document_id and deleted_at is null for update;
  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.workspace_skill_revisions
    where id = p_id and document_id = p_document_id and approved_by = p_staff_id
  ) then
    return;
  end if;
  if document.admin_revision <> p_expected_revision then
    raise exception 'Document changed after it was reviewed' using errcode = '40001';
  end if;
  select id into current_skill_id from public.workspace_skill_revisions
    where document_id = p_document_id and revoked_at is null;
  if current_skill_id is distinct from p_expected_skill_id then
    raise exception 'Skill publication changed' using errcode = '40001';
  end if;
  if document.content is null or document.content in ('null'::jsonb, '""'::jsonb) then
    raise exception 'Add the procedure before publishing' using errcode = '23514';
  end if;
  update public.workspace_skill_revisions set revoked_at = now()
    where document_id = p_document_id and revoked_at is null;
  insert into public.workspace_skill_revisions
    (id, document_id, document_revision, title, description, content, approved_by)
  values (p_id, p_document_id, document.admin_revision, document.title, btrim(p_description), document.content, p_staff_id);
end;
$$;

create function public.revoke_workspace_skill(p_document_id uuid, p_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.notes_documents where id = p_document_id for update;
  update public.workspace_skill_revisions set revoked_at = now()
    where document_id = p_document_id and id = p_id and revoked_at is null;
end;
$$;
revoke all on function public.publish_workspace_skill(uuid, uuid, bigint, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.revoke_workspace_skill(uuid, uuid) from public, anon, authenticated;
grant execute on function public.publish_workspace_skill(uuid, uuid, bigint, text, uuid, uuid) to service_role;
grant execute on function public.revoke_workspace_skill(uuid, uuid) to service_role;

create view public.vadmin_workspace_items with (security_invoker = true) as
select 'file'::text as kind, f.id, f.filename as name, f.folder_id,
  f.created_at, f.updated_at, f.deleted_at, f.mimetype, f.size_bytes,
  to_tsvector('english', concat_ws(' ', f.filename, (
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
revoke all on public.vadmin_workspace_items from public, anon, authenticated;
grant select on public.vadmin_workspace_items to authenticated;

create or replace function admin_operations.validate_references(payload jsonb,previous jsonb,document_only boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  mention jsonb;
  reference_type text;
  reference_id text;
  tab text;
  target uuid;
  exists_target boolean;
begin
  -- Keep the legacy document_only parameter for existing private callers.
  for mention in select value from jsonb_path_query(payload,'$.** ? (@.type == "mention")') value loop
    -- Preserve unresolved historical links during edits; newly introduced links must resolve.
    if previous is not null and exists(
      select 1 from jsonb_path_query(previous,'$.** ? (@.type == "mention")') old_mention
      where old_mention=mention
    ) then continue; end if;
    reference_type := mention#>>'{attrs,type}';
    reference_id := mention#>>'{attrs,id}';
    if reference_type='email' then
      -- New picker results identify individual emails. Existing thread links remain valid.
      if not exists(select 1 from public.email_messages where id=reference_id)
        and not exists(select 1 from public.email_threads where id=reference_id) then
        raise exception 'Referenced entity not found' using errcode='22023';
      end if;
      continue;
    end if;
    tab := case reference_type
      when 'student' then 'students' when 'parent' then 'parents' when 'staff' then 'staff'
      when 'class' then 'classes' when 'session' then 'sessions' when 'invoice' then 'invoices'
      when 'subject' then 'subjects' when 'topic' then 'topics' when 'file' then 'topics_files'
      when 'workspace-file' then 'vadmin_workspace_files'
      when 'note' then 'notes_documents' when 'message' then 'messages'
      when 'adminShift' then 'admin_shifts' when 'admin-shift' then 'admin_shifts'
      when 'tutorLog' then 'tutor_logs' when 'tutor-log' then 'tutor_logs'
      else admin_operations.table_for(reference_type) end;
    if tab is null then raise exception 'Unknown reference type' using errcode='22023'; end if;
    begin target := reference_id::uuid;
    exception when invalid_text_representation then
      raise exception 'Invalid reference ID' using errcode='22023';
    end;
    if reference_type = 'workspace-file' then
      select exists(select 1 from public.vadmin_workspace_files f where f.id = target and f.deleted_at is null)
        into exists_target;
    else
      execute format('select exists(select 1 from public.%I where id=$1)',tab) into exists_target using target;
    end if;
    if not exists_target then raise exception 'Referenced entity not found' using errcode='22023'; end if;
  end loop;
end $$;
revoke all on function admin_operations.validate_references(jsonb,jsonb,boolean) from public,anon,authenticated;

-- Retained Topic deletion hides its file references and bytes.
CREATE OR REPLACE FUNCTION public.can_student_read_file(file_path text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  path_parts text[];
  v_subject_id uuid;
BEGIN
  IF public.current_student_id() IS NULL THEN RETURN false; END IF;
  path_parts := pg_catalog.string_to_array(file_path, '/');

  -- Subject covers keep their existing separate ownership contract.
  IF pg_catalog.array_length(path_parts, 1) >= 3 AND path_parts[2] = '_subject_image' THEN
    BEGIN
      v_subject_id := path_parts[1]::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN false;
    END;
    RETURN EXISTS (
      SELECT 1
      FROM public.files AS file
      JOIN public.subjects_files AS link ON link.file_id = file.id
      JOIN public.vstudent_online_subject_access AS access ON access.subject_id = link.subject_id
      WHERE file.storage_path = file_path AND file.bucket = 'resources'
        AND file.deleted_at IS NULL AND link.subject_id = v_subject_id
    );
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.files AS file
    JOIN public.topics_files AS link ON link.file_id = file.id
    JOIN public.topics AS topic ON topic.id = link.topic_id
    JOIN public.vstudent_online_subject_access AS access ON access.subject_id = topic.subject_id
    WHERE file.storage_path = file_path AND file.bucket = 'resources'
      AND file.deleted_at IS NULL AND topic.deleted_at IS NULL
  );
END;
$$;
COMMENT ON FUNCTION public.can_student_read_file(text) IS
  'Authorizes the exact resources object path through its current linked topic or subject-cover entitlement.';

CREATE OR REPLACE VIEW public.vstudent_topics_files
WITH (security_invoker = false)
AS
SELECT
  tf.id,
  tf.topic_id,
  tf.type,
  tf.index,
  tf.code,
  tf.file_id,
  tf.is_solutions,
  tf.is_solutions_of_id,
  tf.created_at,
  tf.updated_at,
  tf.created_by,
  f.filename,
  f.mimetype,
  f.size_bytes,
  f.storage_path,
  f.bucket,
  f.storage_provider,
  f.metadata AS file_metadata,
  f.deleted_at,
  f.external_url
FROM public.topics_files tf
JOIN public.topics t ON t.id = tf.topic_id
JOIN public.files f ON f.id = tf.file_id
WHERE t.subject_id IN (
  SELECT access.subject_id
  FROM public.vstudent_my_subject_access access
  WHERE access.subject_id IS NOT NULL
)
AND f.deleted_at IS NULL AND t.deleted_at IS NULL
ORDER BY tf.topic_id, tf.type, tf.index;

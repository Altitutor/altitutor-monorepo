-- Publication is stored independently of both internal and teaching Topic links.
alter table public.workspace_files add column student_published boolean not null default false;
update public.workspace_files workspace set student_published = true
where exists (select 1 from public.topics_files topic_file where topic_file.file_id = workspace.file_id);

create or replace function public.register_workspace_catalog_file()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  resource public.files;
begin
  select * into resource from public.files where id = new.file_id for update;
  if resource.deleted_at is not null then
    raise exception 'Restore the file before linking it to a topic' using errcode = '23514';
  end if;
  if resource.bucket = 'resources' or resource.storage_provider = 'external' then
    insert into public.workspace_files (file_id, ready_at, student_published) values (new.file_id, now(), true)
    on conflict (file_id) do nothing;
  end if;
  return new;
end;
$$;
create or replace view public.vadmin_workspace_files with (security_invoker = true) as
select f.id, f.filename, f.mimetype, f.size_bytes, f.created_at, f.updated_at, f.deleted_at,
  f.bucket, f.storage_path, f.storage_provider, f.external_url, w.folder_id,
  coalesce(w.managed_upload, false) as managed_upload,
  exists (
    select 1 from public.topics_files tf join public.topics t on t.id = tf.topic_id
    where tf.file_id = f.id and t.deleted_at is null
  ) as teaching_resource,
  w.student_published
from public.files f
join public.workspace_files w on w.file_id = f.id
where ((select public.is_adminstaff_active()) or current_user = 'service_role')
  and w.ready_at is not null;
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
      AND NOT EXISTS (SELECT 1 FROM public.workspace_files workspace
        WHERE workspace.file_id = file.id AND NOT workspace.student_published)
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
AND NOT EXISTS (SELECT 1 FROM public.workspace_files workspace
  WHERE workspace.file_id = f.id AND NOT workspace.student_published)
ORDER BY tf.topic_id, tf.type, tf.index;

CREATE OR REPLACE VIEW public.vstudent_subject_resources
WITH (security_invoker = false)
AS
WITH RECURSIVE topic_tree AS (
  SELECT
    t.id,
    t.subject_id,
    t.name,
    t.parent_id,
    t.index,
    t.created_at,
    t.updated_at,
    1 AS depth,
    ARRAY[t.id] AS path
  FROM public.topics t
  WHERE t.parent_id IS NULL
    AND t.subject_id IN (
      SELECT access.subject_id
      FROM public.vstudent_my_subject_access access
      WHERE access.subject_id IS NOT NULL
    )

  UNION ALL

  SELECT
    t.id,
    t.subject_id,
    t.name,
    t.parent_id,
    t.index,
    t.created_at,
    t.updated_at,
    tt.depth + 1,
    tt.path || t.id
  FROM public.topics t
  JOIN topic_tree tt ON t.parent_id = tt.id
  WHERE NOT (t.id = ANY(tt.path))
)
SELECT
  tt.id AS topic_id,
  tt.subject_id,
  tt.name AS topic_name,
  tt.parent_id,
  tt.index AS topic_index,
  tt.depth,
  tt.path AS topic_path,
  (
    SELECT json_agg(json_build_object(
      'id', tf.id,
      'type', tf.type,
      'index', tf.index,
      'code', tf.code,
      'is_solutions', tf.is_solutions,
      'is_solutions_of_id', tf.is_solutions_of_id,
      'file_id', tf.file_id,
      'filename', tf.filename,
      'mimetype', tf.mimetype,
      'size_bytes', tf.size_bytes,
      'storage_path', tf.storage_path,
      'bucket', tf.bucket,
      'external_url', tf.external_url,
      'created_at', tf.created_at
    ) ORDER BY tf.type, tf.index)
    FROM public.vstudent_topics_files tf
    WHERE tf.topic_id = tt.id
  ) AS files
FROM topic_tree tt
ORDER BY tt.path;

-- Uploads published explicitly in Files are discoverable without a Topic.
create view public.vstudent_published_workspace_files with (security_invoker = false) as
select file.id, file.filename, file.mimetype, file.size_bytes, file.updated_at, file.storage_path
from public.workspace_files workspace
join public.files file on file.id = workspace.file_id
where workspace.managed_upload and workspace.student_published and workspace.ready_at is not null
  and file.deleted_at is null and file.bucket = 'admin-workspace-files'
  and (select public.current_student_id()) is not null;
revoke all on public.vstudent_published_workspace_files from public, anon;
grant select on public.vstudent_published_workspace_files to authenticated, service_role;

create function public.set_workspace_file_student_publication(p_id uuid, p_expected boolean, p_published boolean)
returns void language plpgsql set search_path = '' as $$
declare current_state boolean;
begin
  perform 1 from public.files where id = p_id and deleted_at is null for update;
  if not found then raise exception 'File is unavailable' using errcode = 'P0002'; end if;
  select student_published into current_state from public.workspace_files
    where file_id = p_id and ready_at is not null for update;
  if not found then raise exception 'File is unavailable' using errcode = 'P0002'; end if;
  if current_state is distinct from p_expected and current_state is distinct from p_published then
    raise exception 'Publication changed' using errcode = '40001';
  end if;
  update public.workspace_files set student_published = p_published where file_id = p_id;
end;
$$;
revoke all on function public.set_workspace_file_student_publication(uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.set_workspace_file_student_publication(uuid, boolean, boolean) to service_role;

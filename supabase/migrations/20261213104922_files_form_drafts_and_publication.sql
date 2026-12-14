-- Files has one Form identity. Existing live columns remain the workflow contract.
alter table public.forms
  add column folder_id uuid references public.notes_folders(id) on delete set null,
  add column move_revision bigint not null default 0,
  add column collection_min_version integer not null default 1,
  add column draft_revision uuid not null default gen_random_uuid(),
  add column draft_name text,
  add column draft_purpose text,
  add column draft_access_type public.form_access_type,
  add column draft_submission_limit public.form_submission_limit,
  add column draft_workflow_key public.form_workflow_key,
  add column draft_workflow_request_expiry_days integer;

create index forms_folder_idx on public.forms (folder_id) where folder_id is not null;

alter table public.form_versions
  add column name text,
  add column purpose text,
  add column access_type public.form_access_type,
  add column submission_limit public.form_submission_limit,
  add column draft_revision uuid,
  add column publication_token_id uuid;

-- Older versions have no title or purpose snapshots. Preserve the values their
-- existing links showed at migration time, before live metadata can change.
update public.form_versions v
set name = f.name, purpose = f.purpose
from public.forms f where f.id = v.form_id;
update public.form_versions v
set access_type = f.access_type, submission_limit = f.submission_limit
from public.forms f where f.latest_published_version_id = v.id;

create unique index form_versions_draft_revision_idx
  on public.form_versions (form_id, draft_revision) where draft_revision is not null;

create trigger guard_form_folder
before insert or update of folder_id on public.forms
for each row execute function public.guard_workspace_file_folder();

create trigger advance_form_move_revision
before update of folder_id on public.forms
for each row when (old.folder_id is distinct from new.folder_id)
execute function public.advance_workspace_move_revision();

create function workspace_database_data.guard_form_folder_retirement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.forms where folder_id = old.id for update;
  if exists (select 1 from public.forms where folder_id = old.id and archived_at is null) then
    raise exception 'Folder contains forms' using errcode = '23514';
  end if;
  update public.forms set folder_id = null where folder_id = old.id and archived_at is not null;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function workspace_database_data.guard_form_folder_retirement() from public, anon, authenticated;

create trigger guard_form_folder_delete
before delete on public.notes_folders for each row
execute function workspace_database_data.guard_form_folder_retirement();
create trigger guard_form_folder_retirement
before update of deleted_at on public.notes_folders for each row
when (old.deleted_at is null and new.deleted_at is not null)
execute function workspace_database_data.guard_form_folder_retirement();

create function workspace_database_data.revoke_archived_form_links()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.form_tokens set revoked_at = new.archived_at
  where form_id = new.id and revoked_at is null;
  return new;
end;
$$;
revoke all on function workspace_database_data.revoke_archived_form_links() from public, anon, authenticated;

create trigger revoke_archived_form_links
after update of archived_at on public.forms for each row
when (old.archived_at is null and new.archived_at is not null)
execute function workspace_database_data.revoke_archived_form_links();

create function public.publish_workspace_form(
  p_id uuid, p_revision uuid, p_token_hash text, p_staff_id uuid, p_blocks jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  draft public.forms;
  version public.form_versions;
  issued public.form_tokens;
  publication_blocks jsonb;
begin
  select * into draft from public.forms where id = p_id and archived_at is null for update;
  if not found then raise exception 'Form not found' using errcode = 'P0002'; end if;

  select * into version from public.form_versions where form_id = p_id and draft_revision = p_revision;
  if found then
    select * into issued from public.form_tokens where id = version.publication_token_id and revoked_at is null;
    if issued.token_hash is distinct from p_token_hash then
      raise exception 'This draft was already published' using errcode = 'PT409';
    end if;
    return jsonb_build_object('version', to_jsonb(version), 'formToken', to_jsonb(issued) - 'token_hash');
  end if;

  if p_revision is distinct from draft.draft_revision then
    raise exception 'The draft has changed' using errcode = 'PT409';
  end if;

  if draft.draft_name is not null then
    draft.name := draft.draft_name;
    draft.purpose := draft.draft_purpose;
    draft.access_type := draft.draft_access_type;
    draft.submission_limit := draft.draft_submission_limit;
    draft.workflow_key := draft.draft_workflow_key;
    draft.workflow_request_expiry_days := draft.draft_workflow_request_expiry_days;
  end if;

  if draft.purpose = 'subsidy_interview' then
    perform pg_advisory_xact_lock(611, 1);
    if exists (
      select 1 from public.forms
      where id <> p_id and purpose = 'subsidy_interview' and status = 'published' and archived_at is null
    ) then
      raise exception 'Another published form is already assigned to subsidy interviews.' using errcode = '23505';
    end if;
  end if;

  -- A recovered draft may reference an ID retired by an intervening
  -- publication. Compare submitted IDs against the entire version history.
  with incoming as (
    select item, position from jsonb_array_elements(p_blocks) with ordinality as block(item, position)
  ), retired as (
    select historical_block.item ->> 'id' as id
    from public.form_versions v
    cross join lateral jsonb_array_elements(v.blocks) as historical_block(item)
    join incoming on incoming.item ->> 'id' = historical_block.item ->> 'id'
    where v.form_id = p_id and historical_block.item ->> 'type' in ('single_choice', 'multi_select', 'short_text', 'long_text', 'number')
    except
    select published_block.item ->> 'id'
    from public.form_versions v
    cross join lateral jsonb_array_elements(v.blocks) as published_block(item)
    where v.id = draft.latest_published_version_id
      and published_block.item ->> 'type' in ('single_choice', 'multi_select', 'short_text', 'long_text', 'number')
  )
  select coalesce(jsonb_agg(
    case when retired.id is not null and incoming.item ->> 'type' <> 'content'
      then jsonb_set(incoming.item, '{id}', to_jsonb('question_' || gen_random_uuid()::text))
      else incoming.item end
    order by incoming.position
  ), '[]'::jsonb)
  into publication_blocks
  from incoming left join retired on retired.id = incoming.item ->> 'id';

  insert into public.form_versions (
    form_id, version_number, blocks, thank_you_message, published_by,
    name, purpose, access_type, submission_limit, draft_revision
  ) values (
    p_id, (select coalesce(max(version_number), 0) + 1 from public.form_versions where form_id = p_id),
    publication_blocks, draft.draft_thank_you_message, p_staff_id,
    draft.name, draft.purpose, draft.access_type, draft.submission_limit, p_revision
  ) returning * into version;

  insert into public.form_tokens (form_id, form_version_id, token_hash, access_type, submission_limit, created_by)
  values (p_id, version.id, p_token_hash, draft.access_type, draft.submission_limit, p_staff_id)
  returning * into issued;

  update public.form_versions set publication_token_id = issued.id where id = version.id returning * into version;
  update public.forms
  set name = draft.name, purpose = draft.purpose, access_type = draft.access_type,
    submission_limit = draft.submission_limit, workflow_key = draft.workflow_key,
    workflow_request_expiry_days = draft.workflow_request_expiry_days,
    draft_blocks = publication_blocks, status = 'published', latest_published_version_id = version.id,
    updated_at = now(), updated_by = p_staff_id
  where id = p_id;

  return jsonb_build_object('version', to_jsonb(version), 'formToken', to_jsonb(issued) - 'token_hash');
end;
$$;

revoke all on function public.publish_workspace_form(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.publish_workspace_form(uuid, uuid, text, uuid, jsonb) to service_role;

-- Keep existing catalog columns and visibility, replacing the response-only row
-- with its Form. Filtering by either type is done before catalog pagination.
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
select 'form'::text, frm.id, coalesce(frm.draft_name, frm.name), frm.folder_id,
  frm.created_at, frm.updated_at, coalesce(frm.archived_at, trash.deleted_at), null::text, null::integer,
  to_tsvector('english', coalesce(frm.draft_name, frm.name) || ' form responses'),
  false, '{}'::uuid[], '[]'::jsonb, false, true
from public.forms frm
left join public.workspace_form_response_trash trash on trash.form_id = frm.id
left join public.notes_folders folder on folder.id = frm.folder_id
where (select public.is_adminstaff_active())
  and (frm.folder_id is null or (folder.id is not null and folder.deleted_at is null));

create function public.restore_workspace_form(p_id uuid, p_staff_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.forms where id = p_id and archived_at is not null for update;
  if found then
    -- Keep old collection closed when returning an archived Form to authoring.
    update public.form_tokens set revoked_at = now() where form_id = p_id and revoked_at is null;
    update public.forms
    set draft_name = coalesce(draft_name, name),
      draft_purpose = coalesce(draft_purpose, purpose),
      draft_access_type = coalesce(draft_access_type, access_type),
      draft_submission_limit = coalesce(draft_submission_limit, submission_limit),
      draft_workflow_key = case when draft_name is null then workflow_key else draft_workflow_key end,
      draft_workflow_request_expiry_days = case when draft_name is null
        then workflow_request_expiry_days else draft_workflow_request_expiry_days end,
      workflow_key = null, workflow_request_expiry_days = null,
      collection_min_version = (select coalesce(max(version_number), 0) + 1 from public.form_versions where form_id = p_id),
      archived_at = null, status = 'draft', draft_revision = gen_random_uuid(), updated_at = now(), updated_by = p_staff_id
    where id = p_id;
  end if;
  delete from public.workspace_form_response_trash where form_id = p_id;
end;
$$;
revoke all on function public.restore_workspace_form(uuid, uuid) from public, anon, authenticated;
grant execute on function public.restore_workspace_form(uuid, uuid) to service_role;

-- Share links are issued only for the publication the staff member saw.
create function public.issue_workspace_form_link(
  p_id uuid, p_version_id uuid, p_token_hash text, p_staff_id uuid, p_reuse boolean default false
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  form public.forms;
begin
  select * into form from public.forms where id = p_id and archived_at is null and status = 'published' for update;
  if not found or form.latest_published_version_id is distinct from p_version_id then
    raise exception 'The current publication has changed' using errcode = 'PT409';
  end if;

  -- A repeated Copy link reuses its existing active token while still
  -- validating the current publication under the same lock.
  if p_reuse then
    if exists (
      select 1 from public.form_tokens
      where token_hash = p_token_hash and form_id = p_id and form_version_id = p_version_id
        and revoked_at is null and (expires_at is null or expires_at > now())
    ) then return; end if;
    raise exception 'The share link is no longer available' using errcode = 'PT409';
  end if;

  insert into public.form_tokens (form_id, form_version_id, token_hash, access_type, submission_limit, created_by)
  values (p_id, p_version_id, p_token_hash, form.access_type, form.submission_limit, p_staff_id);
end;
$$;
revoke all on function public.issue_workspace_form_link(uuid, uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.issue_workspace_form_link(uuid, uuid, text, uuid, boolean) to service_role;

-- Ordinary token submissions and archive share the parent Form lock. The
-- student exit completion transaction keeps its existing workflow lock order.
create function workspace_database_data.guard_form_collection_response()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.student_exit_requests where form_token_id = new.form_token_id) then
    return new;
  end if;

  perform 1 from public.forms f
  join public.form_versions v on v.id = new.form_version_id and v.form_id = f.id
  join public.form_tokens t on t.id = new.form_token_id and t.form_id = f.id and t.form_version_id = v.id
  where f.id = new.form_id and f.archived_at is null and f.status = 'published'
    and v.version_number >= f.collection_min_version and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > now())
  for share of f;
  if not found then raise exception 'This form is no longer accepting responses' using errcode = 'PT409'; end if;
  return new;
end;
$$;
revoke all on function workspace_database_data.guard_form_collection_response() from public, anon, authenticated;

create trigger guard_form_collection_response
before insert on public.form_responses
for each row when (new.form_token_id is not null)
execute function workspace_database_data.guard_form_collection_response();

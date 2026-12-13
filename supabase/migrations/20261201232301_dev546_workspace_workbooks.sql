-- Native workbooks keep authored inputs and access separate from uploaded files.
create schema workspace_workbook_private;
revoke all on schema workspace_workbook_private from public, anon, authenticated;
grant usage on schema workspace_workbook_private to authenticated;

create table public.workspace_workbooks (
  id uuid primary key,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 255
    and title !~ '[[:cntrl:]/]' and strpos(title, chr(92)) = 0),
  folder_id uuid references public.notes_folders(id),
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision bigint not null default 1,
  structure_revision bigint not null default 1
);
create index workspace_workbooks_folder_idx on public.workspace_workbooks (folder_id);
alter table public.workspace_workbooks enable row level security;
revoke all on public.workspace_workbooks from public, anon, authenticated, service_role;
grant select on public.workspace_workbooks to authenticated;
create policy workspace_workbooks_admin_read on public.workspace_workbooks
  for select to authenticated using ((select public.is_adminstaff_active()));

create table workspace_workbook_private.sheets (
  id uuid primary key default gen_random_uuid(),
  workbook_id uuid not null references public.workspace_workbooks(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 31
    and name !~ '[[:cntrl:]]' and translate(name, '[]:*?/\', '') = name
    and left(name, 1) <> chr(39) and right(name, 1) <> chr(39)),
  position integer not null,
  unique (workbook_id, position)
);
create unique index workspace_workbook_sheet_names
  on workspace_workbook_private.sheets (workbook_id, lower(name));

create table workspace_workbook_private.cells (
  sheet_id uuid not null references workspace_workbook_private.sheets(id) on delete cascade,
  row_number integer not null check (row_number between 1 and 1000),
  column_number integer not null check (column_number between 1 and 100),
  input text check (octet_length(input) between 1 and 2048),
  version bigint not null check (version > 0),
  primary key (sheet_id, row_number, column_number)
);
comment on column workspace_workbook_private.cells.input is
  'NULL marks a cleared coordinate; its version prevents a stale edit from treating it as unedited.';

create table workspace_workbook_private.receipts (
  workbook_id uuid not null references public.workspace_workbooks(id) on delete cascade,
  actor_id uuid not null,
  request_id uuid not null,
  fingerprint bytea not null,
  result jsonb not null,
  primary key (workbook_id, actor_id, request_id)
);

alter table workspace_workbook_private.sheets enable row level security;
alter table workspace_workbook_private.cells enable row level security;
alter table workspace_workbook_private.receipts enable row level security;
revoke all on workspace_workbook_private.sheets, workspace_workbook_private.cells,
  workspace_workbook_private.receipts from public, anon, authenticated, service_role;

create function workspace_workbook_private.require_admin()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  staff_id uuid;
begin
  if (select auth.uid()) is null or not (select public.is_adminstaff_active()) then
    raise exception 'AdminStaff access is required' using errcode = '42501';
  end if;
  staff_id := (select public.current_staff_id());
  if staff_id is null then
    raise exception 'AdminStaff access is required' using errcode = '42501';
  end if;
  return staff_id;
end;
$$;

-- Both creation and movement lock the active folder before assigning it. A
-- retaining trigger on the same folder row handles retirement in either order.
create function workspace_workbook_private.require_active_folder(p_folder_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if p_folder_id is not null then
    perform 1 from public.notes_folders f
      where f.id = p_folder_id and f.deleted_at is null for no key update;
    if not found then
      raise exception 'Folder is no longer available' using errcode = '23514';
    end if;
  end if;
end;
$$;

create function workspace_workbook_private.keep_workbook_folder()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.workspace_workbooks w where w.folder_id = old.id
      and w.deleted_at is null) then
    raise exception 'Folder contains workbooks' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger keep_workbook_folder
before update of deleted_at on public.notes_folders
for each row when (old.deleted_at is null and new.deleted_at is not null)
execute function workspace_workbook_private.keep_workbook_folder();

create function workspace_workbook_private.create_workbook(p_id uuid, p_title text, p_folder_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  staff_id uuid := workspace_workbook_private.require_admin();
  actor uuid := (select auth.uid());
  request_hash bytea := extensions.digest(jsonb_build_object(
    'type', 'create', 'title', p_title, 'folderId', p_folder_id)::text, 'sha256');
  response jsonb := jsonb_build_object('id', p_id);
begin
  if p_id is null or p_title is null then
    raise exception 'Specify a workbook ID and name' using errcode = '22023';
  end if;

  -- A retried creation can succeed even if the original folder has since closed.
  if exists (select 1 from workspace_workbook_private.receipts r
      where r.workbook_id = p_id and r.actor_id = actor and r.request_id = p_id
        and r.fingerprint = request_hash) then
    return response;
  end if;
  perform workspace_workbook_private.require_active_folder(p_folder_id);

  insert into public.workspace_workbooks (id, title, folder_id, created_by)
    values (p_id, p_title, p_folder_id, staff_id) on conflict (id) do nothing;
  if not found then
    if exists (select 1 from workspace_workbook_private.receipts r
        where r.workbook_id = p_id and r.actor_id = actor and r.request_id = p_id
          and r.fingerprint = request_hash) then
      return response;
    end if;
    raise exception 'Workbook ID already used' using errcode = '23505';
  end if;

  insert into workspace_workbook_private.sheets (workbook_id, name, position)
    values (p_id, 'Sheet 1', 1);
  insert into workspace_workbook_private.receipts (workbook_id, actor_id, request_id, fingerprint, result)
    values (p_id, actor, p_id, request_hash, response);
  return response;
end;
$$;

create function workspace_workbook_private.read_workbook(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  snapshot jsonb;
begin
  perform workspace_workbook_private.require_admin();
  select jsonb_build_object(
    'id', w.id, 'title', w.title, 'folderId', w.folder_id, 'deletedAt', w.deleted_at,
    'revision', w.revision, 'structureRevision', w.structure_revision,
    'sheets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'position', s.position,
        'cells', coalesce((
          select jsonb_agg(jsonb_build_object(
            'row', c.row_number, 'column', c.column_number, 'input', c.input, 'version', c.version
          ) order by c.row_number, c.column_number)
          from workspace_workbook_private.cells c where c.sheet_id = s.id
        ), '[]'::jsonb)
      ) order by s.position)
      from workspace_workbook_private.sheets s where s.workbook_id = w.id
    ), '[]'::jsonb))
  into snapshot from public.workspace_workbooks w where w.id = p_id;
  if not found then raise exception 'Workbook not found' using errcode = 'P0002'; end if;
  return snapshot;
end;
$$;

create function public.create_workspace_workbook(p_id uuid, p_title text, p_folder_id uuid default null)
returns jsonb language sql set search_path = '' as $$
  select workspace_workbook_private.create_workbook(p_id, p_title, p_folder_id);
$$;

create function public.read_workspace_workbook(p_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select workspace_workbook_private.read_workbook(p_id);
$$;

revoke execute on all functions in schema workspace_workbook_private from public, anon, authenticated;
grant execute on function workspace_workbook_private.create_workbook(uuid,text,uuid),
  workspace_workbook_private.read_workbook(uuid) to authenticated;
revoke all on function public.create_workspace_workbook(uuid,text,uuid),
  public.read_workspace_workbook(uuid) from public, anon, authenticated;
grant execute on function public.create_workspace_workbook(uuid,text,uuid),
  public.read_workspace_workbook(uuid) to authenticated;

-- The caller holds the workbook row lock. Validate the entire paste before
-- writing anything, then compare only the cells present in the patch.
create function workspace_workbook_private.save_cells(
  p_workbook_id uuid, p_sheet_id uuid, p_changes jsonb, p_version bigint
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  conflict_cells jsonb;
  added_coordinates integer;
begin
  if jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception 'Specify a batch of cells' using errcode = '22023';
  end if;
  if jsonb_array_length(p_changes) not between 1 and 200 then
    raise exception 'Save between 1 and 200 cells per change' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_changes) edit
    where jsonb_typeof(edit) is distinct from 'object'
      or jsonb_typeof(edit->'row') is distinct from 'number'
      or jsonb_typeof(edit->'column') is distinct from 'number'
      or jsonb_typeof(edit->'expectedVersion') is distinct from 'number'
      or not (edit ? 'input')
      or jsonb_typeof(edit->'input') not in ('string','null')
      or octet_length(edit->>'input') not between 1 and 2048
  ) then
    raise exception 'Specify each cell address, input, and expected version' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_changes)
      as edit("row" integer, "column" integer, "expectedVersion" bigint)
    group by edit."row", edit."column"
    having count(*) > 1
      or edit."row" not between 1 and 1000 or edit."column" not between 1 and 100
      or min(edit."expectedVersion") < 0
  ) then
    raise exception 'A cell address or version is invalid or repeated' using errcode = '22023';
  end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'row', edit."row", 'column', edit."column", 'input', saved.input,
      'version', coalesce(saved.version, 0)
    ) order by edit."row", edit."column") filter (
      where edit."expectedVersion" is distinct from coalesce(saved.version, 0)
    ), '[]'::jsonb),
    count(*) filter (where saved.sheet_id is null)
  into conflict_cells, added_coordinates
  from jsonb_to_recordset(p_changes) as edit("row" integer, "column" integer, "expectedVersion" bigint)
  left join workspace_workbook_private.cells saved on saved.sheet_id = p_sheet_id
    and saved.row_number = edit."row" and saved.column_number = edit."column";
  if conflict_cells <> '[]'::jsonb then return conflict_cells; end if;

  if added_coordinates > 0 and added_coordinates + (
    select count(*) from workspace_workbook_private.cells c
    join workspace_workbook_private.sheets s on s.id = c.sheet_id where s.workbook_id = p_workbook_id
  ) > 5000 then
    raise exception 'This workbook has reached its 5,000 cell changes limit' using errcode = '23514';
  end if;

  insert into workspace_workbook_private.cells (sheet_id, row_number, column_number, input, version)
    select p_sheet_id, edit."row", edit."column", edit.input, p_version
    from jsonb_to_recordset(p_changes) as edit("row" integer, "column" integer, input text)
  on conflict (sheet_id, row_number, column_number)
    do update set input = excluded.input, version = excluded.version;
  return null;
end;
$$;

-- The receipt stores the successful revision instead of duplicating cell
-- contents. The original payload can reconstruct an authenticated exact replay.
create function workspace_workbook_private.saved_cell_state(p_changes jsonb, p_version bigint)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object(
    'row', edit."row", 'column', edit."column", 'input', edit.input, 'version', p_version
  ) order by edit."row", edit."column")
  from jsonb_to_recordset(p_changes) as edit("row" integer, "column" integer, input text);
$$;

create function workspace_workbook_private.patch_workbook(
  p_id uuid, p_request_id uuid, p_change jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  workbook public.workspace_workbooks%rowtype;
  change_type text := p_change->>'type';
  request_hash bytea;
  prior_receipt workspace_workbook_private.receipts%rowtype;
  sheet_id uuid;
  response jsonb;
  conflict_cells jsonb;
  next_revision bigint;
  next_structure_revision bigint;
begin
  perform workspace_workbook_private.require_admin();
  if p_id is null or p_request_id is null
    or jsonb_typeof(p_change) is distinct from 'object'
    or pg_column_size(p_change) > 600000
    or change_type is null or change_type not in (
      'edit-cells','add-sheet','rename-sheet','delete-sheet','rename','move','trash','restore'
    ) then
    raise exception 'Specify a valid workbook change' using errcode = '22023';
  end if;

  select w.* into workbook from public.workspace_workbooks w where w.id = p_id for no key update;
  if not found then raise exception 'Workbook not found' using errcode = 'P0002'; end if;
  request_hash := extensions.digest(p_change::text, 'sha256');
  select r.* into prior_receipt from workspace_workbook_private.receipts r
    where r.workbook_id = p_id and r.actor_id = actor and r.request_id = p_request_id;
  if found then
    if prior_receipt.fingerprint <> request_hash then
      raise exception 'Workbook request key reused' using errcode = '22023';
    end if;
    if change_type = 'edit-cells' then
      return prior_receipt.result || jsonb_build_object('cells',
        workspace_workbook_private.saved_cell_state(p_change->'changes', (prior_receipt.result->>'revision')::bigint));
    end if;
    return prior_receipt.result;
  end if;

  if workbook.deleted_at is not null and change_type <> 'restore' then
    raise exception 'Restore this workbook before editing' using errcode = '23514';
  end if;
  next_revision := workbook.revision + 1;
  next_structure_revision := workbook.structure_revision;
  if change_type in ('edit-cells','rename-sheet','delete-sheet') then
    if jsonb_typeof(p_change->'sheetId') is distinct from 'string' then
      raise exception 'Specify a sheet ID' using errcode = '22023';
    end if;
    sheet_id := (p_change->>'sheetId')::uuid;
  end if;

  if change_type <> 'edit-cells' then
    if jsonb_typeof(p_change->'expectedStructureRevision') is distinct from 'number' then
      raise exception 'Specify an expected workbook structure version' using errcode = '22023';
    end if;
    if (p_change->>'expectedStructureRevision')::bigint is distinct from workbook.structure_revision then
      return jsonb_build_object('status','conflict','reason','structure',
        'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
    end if;
    next_structure_revision := next_structure_revision + 1;
  end if;

  if sheet_id is not null and not exists (
    select 1 from workspace_workbook_private.sheets s where s.workbook_id = p_id and s.id = sheet_id
  ) then
    return jsonb_build_object('status','conflict','reason','sheet',
      'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
  end if;

  if change_type in ('rename-sheet','delete-sheet') and exists (
    select 1 from workspace_workbook_private.cells c
    join workspace_workbook_private.sheets s on s.id = c.sheet_id
    where s.workbook_id = p_id and left(c.input, 1) = '='
  ) then
    raise exception 'Clear workbook formulas before renaming or deleting a sheet' using errcode = '23514';
  end if;
  if change_type in ('add-sheet','rename-sheet') and jsonb_typeof(p_change->'name') is distinct from 'string' then
    raise exception 'Specify a sheet name' using errcode = '22023';
  end if;

  case change_type
    when 'edit-cells' then
      conflict_cells := workspace_workbook_private.save_cells(
        p_id, sheet_id, p_change->'changes', next_revision);
      if conflict_cells is not null then
        return jsonb_build_object('status','conflict','reason','cells','revision',workbook.revision,
          'structureRevision',workbook.structure_revision,'cells',conflict_cells);
      end if;
    when 'add-sheet' then
      if (select count(*) from workspace_workbook_private.sheets s where s.workbook_id = p_id) >= 20 then
        raise exception 'A workbook can have up to 20 sheets' using errcode = '23514';
      end if;
      insert into workspace_workbook_private.sheets (workbook_id, name, position)
        select p_id, p_change->>'name', coalesce(max(s.position),0) + 1
        from workspace_workbook_private.sheets s where s.workbook_id = p_id
        returning id into sheet_id;
    when 'rename-sheet' then
      update workspace_workbook_private.sheets s set name = p_change->>'name' where s.id = sheet_id;
    when 'delete-sheet' then
      if (select count(*) from workspace_workbook_private.sheets s where s.workbook_id = p_id) <= 1 then
        raise exception 'Keep at least one sheet in the workbook' using errcode = '23514';
      end if;
      delete from workspace_workbook_private.sheets s where s.id = sheet_id;
    when 'rename' then
      if jsonb_typeof(p_change->'title') is distinct from 'string' then
        raise exception 'Specify a workbook name' using errcode = '22023';
      end if;
      workbook.title := p_change->>'title';
    when 'move' then
      if not (p_change ? 'folderId') or jsonb_typeof(p_change->'folderId') not in ('string','null') then
        raise exception 'Specify a folder ID or the Files root' using errcode = '22023';
      end if;
      workbook.folder_id := (p_change->>'folderId')::uuid;
      perform workspace_workbook_private.require_active_folder(workbook.folder_id);
    when 'trash' then
      workbook.deleted_at := now();
    when 'restore' then
      if workbook.deleted_at is null then
        raise exception 'This workbook is already active' using errcode = '23514';
      end if;
      -- A folder can retire while its only workbook is already in Trash.
      select f.id into workbook.folder_id from public.notes_folders f
        where f.id = workbook.folder_id and f.deleted_at is null for no key update;
      workbook.deleted_at := null;
  end case;

  update public.workspace_workbooks w set
    title = workbook.title, folder_id = workbook.folder_id, deleted_at = workbook.deleted_at,
    revision = next_revision, structure_revision = next_structure_revision, updated_at = now()
  where w.id = p_id;
  response := jsonb_build_object('status','saved','revision',next_revision,
    'structureRevision',next_structure_revision,'cells','[]'::jsonb);
  if change_type = 'add-sheet' then
    response := response || jsonb_build_object('sheetId',sheet_id);
  end if;
  insert into workspace_workbook_private.receipts (workbook_id, actor_id, request_id, fingerprint, result)
    values (p_id, actor, p_request_id, request_hash, response);
  if change_type = 'edit-cells' then
    response := response || jsonb_build_object('cells',
      workspace_workbook_private.saved_cell_state(p_change->'changes', next_revision));
  end if;
  return response;
end;
$$;

create function public.patch_workspace_workbook(p_id uuid, p_request_id uuid, p_change jsonb)
returns jsonb language sql set search_path = '' as $$
  select workspace_workbook_private.patch_workbook(p_id, p_request_id, p_change);
$$;

revoke execute on function workspace_workbook_private.save_cells(uuid,uuid,jsonb,bigint),
  workspace_workbook_private.saved_cell_state(jsonb,bigint),
  workspace_workbook_private.patch_workbook(uuid,uuid,jsonb),
  public.patch_workspace_workbook(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function workspace_workbook_private.patch_workbook(uuid,uuid,jsonb),
  public.patch_workspace_workbook(uuid,uuid,jsonb) to authenticated;

-- Broadcast rows become visible at commit. Only a revision is sent so the
-- browser must fetch the current workbook again through its access boundary.
create function workspace_workbook_private.broadcast_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('revision',new.revision),'changed',
    'workspace-workbook:' || new.id,true);
  return null;
end;
$$;
revoke execute on function workspace_workbook_private.broadcast_change() from public, anon, authenticated;
create trigger broadcast_workspace_workbook_change after update of revision on public.workspace_workbooks
for each row when (old.revision is distinct from new.revision)
execute function workspace_workbook_private.broadcast_change();

-- Realtime performs its permission probe with a synthetic row. The sender and
-- client channel enforce privacy; the probe itself need only match the topic.
create policy workspace_workbook_broadcast_read on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and topic = (select realtime.topic())
  and case
    when (select realtime.topic()) ~ '^workspace-workbook:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then exists (select 1 from public.workspace_workbooks w
      where w.id = substring((select realtime.topic()) from 20)::uuid
        and (select public.is_adminstaff_active()))
    else false
  end
);

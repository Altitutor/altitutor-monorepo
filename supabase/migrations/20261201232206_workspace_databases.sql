-- DEV-547. Files lists metadata through its caller-scoped catalogue. Content
-- writes must go through the conditional operation boundary below.
create table public.workspace_databases (
  id uuid primary key,
  name text not null check (length(btrim(name)) between 1 and 160),
  folder_id uuid references public.notes_folders(id) on delete set null,
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  schema_revision integer not null default 1 check (schema_revision > 0)
);
create index workspace_databases_folder_idx on public.workspace_databases(folder_id);
alter table public.workspace_databases enable row level security;
create policy workspace_databases_admin_read on public.workspace_databases
  for select to authenticated using ((select public.is_adminstaff_active()));
revoke all on public.workspace_databases from public, anon, authenticated;
grant select on public.workspace_databases to authenticated, service_role;

create schema workspace_database_data;
revoke all on schema workspace_database_data from public, anon, authenticated;
grant usage on schema workspace_database_data to authenticated;

create table workspace_database_data.fields (
  database_id uuid not null references public.workspace_databases(id) on delete cascade,
  id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 160),
  type text not null check (type in ('text', 'number', 'date', 'checkbox', 'select', 'url', 'file')),
  options text[] not null default '{}' check (cardinality(options) <= 100),
  position integer not null,
  deleted_at timestamptz,
  primary key (database_id, id)
);
create unique index workspace_database_field_name_idx
  on workspace_database_data.fields(database_id, lower(name)) where deleted_at is null;

create table workspace_database_data.records (
  database_id uuid not null references public.workspace_databases(id) on delete cascade,
  id uuid not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  primary key (database_id, id)
);
create index workspace_database_records_scan_idx
  on workspace_database_data.records(database_id, created_at, id);

create table workspace_database_data.cells (
  database_id uuid not null,
  record_id uuid not null,
  field_id uuid not null,
  value jsonb not null,
  revision integer not null check (revision > 0),
  primary key (database_id, record_id, field_id),
  foreign key (database_id, record_id) references workspace_database_data.records(database_id, id) on delete cascade,
  foreign key (database_id, field_id) references workspace_database_data.fields(database_id, id) on delete cascade
);
create index workspace_database_cells_field_idx
  on workspace_database_data.cells(database_id, field_id, record_id);

create table workspace_database_data.views (
  database_id uuid not null references public.workspace_databases(id) on delete cascade,
  id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 160),
  config jsonb not null,
  primary key (database_id, id),
  unique (database_id, name)
);

create table workspace_database_data.receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  fingerprint bytea not null,
  response jsonb not null,
  primary key (user_id, request_id)
);
alter table workspace_database_data.fields enable row level security;
alter table workspace_database_data.records enable row level security;
alter table workspace_database_data.cells enable row level security;
alter table workspace_database_data.views enable row level security;
alter table workspace_database_data.receipts enable row level security;
revoke all on all tables in schema workspace_database_data from public, anon, authenticated;

-- Match Files folder retirement and placement by locking the destination.
create function workspace_database_data.lock_folder(p_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if p_id is null then return; end if;
  perform 1 from public.notes_folders where id = p_id and deleted_at is null for no key update;
  if not found then raise exception 'Folder is no longer available' using errcode = '23514'; end if;
end;
$$;

create function workspace_database_data.guard_folder_retirement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.workspace_databases where folder_id = old.id and deleted_at is null) then
    raise exception 'Folder contains databases' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger guard_workspace_database_folder_delete
  before delete on public.notes_folders for each row
  execute function workspace_database_data.guard_folder_retirement();
create trigger guard_workspace_database_folder_retirement
  before update of deleted_at on public.notes_folders
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function workspace_database_data.guard_folder_retirement();

create function workspace_database_data.broadcast_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('revision', new.revision),
    'changed', 'workspace-database:' || new.id, true);
  return null;
end;
$$;
create trigger workspace_database_changed after insert or update of revision on public.workspace_databases
  for each row execute function workspace_database_data.broadcast_change();

-- Sends no row contents. Reconnected clients obtain a new authenticated snapshot.
-- The Realtime authorization probe supplies topic + extension, not private=true.
create policy workspace_database_broadcast_select on realtime.messages for select to authenticated
  using (
    extension = 'broadcast' and topic = (select realtime.topic())
    and case when (select realtime.topic()) ~ '^workspace-database:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then exists (
        select 1 from public.workspace_databases d
        where d.id = substring((select realtime.topic()) from 20)::uuid and d.deleted_at is null
      ) else false end
  );

create function workspace_database_data.replay(p_request_id uuid, p_fingerprint bytea)
returns jsonb language plpgsql set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  prior workspace_database_data.receipts;
begin
  if p_request_id is null then raise exception 'A request ID is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('workspace-database:' || caller || ':' || p_request_id, 0));
  select * into prior from workspace_database_data.receipts where user_id = caller and request_id = p_request_id;
  if found and prior.fingerprint <> p_fingerprint then
    raise exception 'Request key was reused for another change' using errcode = '22023';
  end if;
  return prior.response;
end;
$$;

create function workspace_database_data.result(p_database public.workspace_databases, p_target text default null)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'status', case when p_target is null then 'saved' else 'conflict' end,
    'id', p_database.id, 'revision', p_database.revision, 'schemaRevision', p_database.schema_revision,
    'target', p_target
  ));
$$;

create function workspace_database_data.create_database(
  p_id uuid, p_name text, p_folder_id uuid, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := admin_operations.assert_actor();
  fingerprint bytea := sha256(convert_to(jsonb_build_array('create', p_id, p_name, p_folder_id)::text, 'UTF8'));
  response jsonb := workspace_database_data.replay(p_request_id, fingerprint);
  item public.workspace_databases;
begin
  if response is not null then return response; end if;
  if p_id is null or p_name is null or length(btrim(p_name)) not between 1 and 160 then
    raise exception 'Enter a database name' using errcode = '22023';
  end if;
  perform workspace_database_data.lock_folder(p_folder_id);
  insert into public.workspace_databases (id, name, folder_id, created_by)
    values (p_id, btrim(p_name), p_folder_id, actor)
    returning * into item;
  response := workspace_database_data.result(item);
  insert into workspace_database_data.receipts values ((select auth.uid()), p_request_id, fingerprint, response);
  return response;
end;
$$;

create function workspace_database_data.validate_cell(
  p_field workspace_database_data.fields, p_value jsonb
) returns void language plpgsql set search_path = '' as $$
declare
  value_type text := jsonb_typeof(p_value);
  text_value text := p_value #>> '{}';
begin
  if value_type = 'null' then return; end if;
  if not coalesce(case p_field.type
    when 'text' then value_type = 'string' and length(text_value) <= 8000
    when 'number' then case when value_type = 'number' then abs(text_value::numeric) <= 9007199254740991 else false end
    when 'checkbox' then value_type = 'boolean'
    when 'date' then value_type = 'string' and text_value ~ '^\d{4}-\d{2}-\d{2}$'
    when 'select' then value_type = 'string' and text_value = any(p_field.options)
    when 'url' then value_type = 'string' and length(text_value) <= 2048 and text_value ~* '^https?://[^[:space:]]+$'
    when 'file' then value_type = 'string' and text_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  end, false) then
    raise exception 'Enter a valid % value', p_field.type using errcode = '22023';
  end if;
  if p_field.type = 'date' then
    perform text_value::date;
  elsif p_field.type = 'file' and not exists (
    select 1 from public.vadmin_workspace_items
    where id = text_value::uuid and kind in ('file', 'document') and deleted_at is null
  ) then
    raise exception 'Linked Files item is unavailable' using errcode = '23514';
  end if;
end;
$$;

create function workspace_database_data.validate_view(p_database_id uuid, p_config jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  config_sort jsonb := p_config->'sort';
  config_filter jsonb := p_config->'filter';
  filter_field workspace_database_data.fields;
begin
  if jsonb_typeof(p_config) is distinct from 'object' or not (p_config ?& array['sort','filter']) then
    raise exception 'Invalid table view' using errcode = '22023';
  end if;
  if jsonb_typeof(config_sort) <> 'null' and (
    jsonb_typeof(config_sort) <> 'object' or coalesce(config_sort->>'direction', '') not in ('asc', 'desc')
    or not exists (
      select 1 from workspace_database_data.fields
      where database_id = p_database_id and id = (config_sort->>'fieldId')::uuid and deleted_at is null
    )
  ) then
    raise exception 'Choose a current field to sort this view' using errcode = '22023';
  end if;
  if jsonb_typeof(config_filter) = 'null' then return; end if;
  select * into filter_field from workspace_database_data.fields
    where database_id = p_database_id and id = (config_filter->>'fieldId')::uuid and deleted_at is null;
  if not found or jsonb_typeof(config_filter) <> 'object' or not config_filter ? 'value'
    or coalesce(config_filter->>'operator', '') not in ('equals', 'contains', 'empty') then
    raise exception 'Choose a current field and filter operator' using errcode = '22023';
  end if;

  if config_filter->>'operator' = 'equals' then
    perform workspace_database_data.validate_cell(filter_field, config_filter->'value');
  elsif config_filter->>'operator' = 'contains'
    and (filter_field.type not in ('text','url','select')
      or jsonb_typeof(config_filter->'value') <> 'string'
      or length(config_filter->>'value') not between 1 and 100) then
    raise exception 'Contains needs a short text value' using errcode = '22023';
  end if;
end;
$$;

create function workspace_database_data.change_database(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fingerprint bytea;
  response jsonb;
  item public.workspace_databases;
  target_record workspace_database_data.records;
  target_field workspace_database_data.fields;
  saved_cell workspace_database_data.cells;
  operation text := p_operation->>'type';
  target_id uuid;
  target_name text;
  destination uuid;
  field_options text[];
  value_to_save jsonb;
  cell_result jsonb;
  current_revision integer;
  changes_schema boolean;
  target_conflict text;
  apply_change boolean := true;
begin
  perform admin_operations.assert_actor();
  if p_id is null or operation is null or jsonb_typeof(p_operation) <> 'object'
    or octet_length(p_operation::text) > 64000 then
    raise exception 'Invalid database operation' using errcode = '22023';
  end if;
  fingerprint := sha256(convert_to(jsonb_build_array('change', p_id, p_operation)::text, 'UTF8'));
  response := workspace_database_data.replay(p_request_id, fingerprint);
  if response is not null then return response; end if;

  select * into item from public.workspace_databases where id = p_id for update;
  if not found or (item.deleted_at is not null and operation <> 'restore-database') then
    raise exception 'Database is unavailable' using errcode = 'P0002';
  end if;

  changes_schema := operation in (
    'rename-database', 'move-database', 'trash-database', 'restore-database',
    'add-field', 'rename-field', 'trash-field', 'save-view', 'delete-view'
  );
  if changes_schema and (p_operation->>'expectedSchemaRevision')::integer is distinct from item.schema_revision then
    target_conflict := 'schema';
    apply_change := false;
  elsif operation in ('set-cell', 'trash-record', 'restore-record') then
    target_id := coalesce(p_operation->>'recordId', p_operation->>'id')::uuid;
    select * into target_record from workspace_database_data.records
      where database_id = p_id and id = target_id;
    if not found or (target_record.deleted_at is not null and operation = 'set-cell') then
      raise exception 'Record is unavailable' using errcode = 'P0002';
    end if;
    if operation in ('trash-record', 'restore-record') and
      (p_operation->>'expectedRecordRevision')::integer is distinct from target_record.revision then
      target_conflict := 'record';
      apply_change := false;
    end if;
  end if;

  if apply_change then
    if operation in ('rename-database', 'add-field', 'rename-field', 'save-view') then
      target_name := btrim(p_operation->>'name');
      if target_name is null or length(target_name) not between 1 and 160 then
        raise exception 'Enter a name between 1 and 160 characters' using errcode = '22023';
      end if;
    end if;

    case operation
    when 'rename-database' then
      item.name := target_name;
    when 'move-database' then
      if not p_operation ? 'folderId' then
        raise exception 'Choose a folder or the Files root' using errcode = '22023';
      end if;
      item.folder_id := (p_operation->>'folderId')::uuid;
      perform workspace_database_data.lock_folder(item.folder_id);
    when 'trash-database' then
      item.deleted_at := now();
    when 'restore-database' then
      select id into destination from public.notes_folders
        where id = item.folder_id and deleted_at is null for no key update;
      item.folder_id := destination;
      item.deleted_at := null;
    when 'add-field' then
      if jsonb_typeof(p_operation->'options') is distinct from 'array' or
        coalesce(p_operation->>'fieldType', '') not in ('text','number','checkbox','date','select','url','file') then
        raise exception 'Choose a supported field type' using errcode = '22023';
      end if;
      if exists (
        select 1 from jsonb_array_elements(p_operation->'options') as option(element)
        where jsonb_typeof(element) <> 'string' or length(btrim(element#>>'{}')) not between 1 and 100
      ) then
        raise exception 'Select options must be non-empty text' using errcode = '22023';
      end if;
      select coalesce(array_agg(btrim(value) order by position), '{}'::text[]) into field_options
        from jsonb_array_elements_text(p_operation->'options') with ordinality as option(value, position);
      if cardinality(field_options) > 100
        or cardinality(field_options) <> (select count(distinct option) from unnest(field_options) as options(option))
        or ((p_operation->>'fieldType' = 'select') is distinct from (cardinality(field_options) > 0)) then
        raise exception 'Choose unique options for a select field' using errcode = '22023';
      end if;
      if (select count(*) from workspace_database_data.fields where database_id = p_id and deleted_at is null) >= 100 then
        raise exception 'A database can have at most 100 active fields' using errcode = '23514';
      end if;
      insert into workspace_database_data.fields(database_id, id, name, type, options, position)
        values (
          p_id, (p_operation->>'id')::uuid, target_name, p_operation->>'fieldType', field_options,
          (select coalesce(max(position), 0) + 1 from workspace_database_data.fields where database_id = p_id)
        );
    when 'rename-field' then
      update workspace_database_data.fields set name = target_name
        where database_id = p_id and id = (p_operation->>'id')::uuid and deleted_at is null;
      if not found then raise exception 'Field is unavailable' using errcode = 'P0002'; end if;
    when 'trash-field' then
      target_id := (p_operation->>'id')::uuid;
      update workspace_database_data.fields set deleted_at = now()
        where database_id = p_id and id = target_id and deleted_at is null;
      if not found then raise exception 'Field is unavailable' using errcode = 'P0002'; end if;
      update workspace_database_data.views set config = jsonb_build_object(
        'sort', case when config#>>'{sort,fieldId}' = target_id::text then 'null'::jsonb else config->'sort' end,
        'filter', case when config#>>'{filter,fieldId}' = target_id::text then 'null'::jsonb else config->'filter' end
      ) where database_id = p_id and (
        config#>>'{sort,fieldId}' = target_id::text or config#>>'{filter,fieldId}' = target_id::text
      );
    when 'add-record' then
      insert into workspace_database_data.records (database_id,id) values (p_id,(p_operation->>'id')::uuid);
    when 'trash-record', 'restore-record' then
      update workspace_database_data.records set revision = revision + 1,
        deleted_at = case when operation = 'trash-record' then now() else null end
        where database_id = p_id and id = target_record.id;
    when 'set-cell' then
      select * into target_field from workspace_database_data.fields
        where database_id = p_id and id = (p_operation->>'fieldId')::uuid and deleted_at is null;
      if not found then raise exception 'Field is unavailable' using errcode = 'P0002'; end if;
      value_to_save := p_operation->'value';
      perform workspace_database_data.validate_cell(target_field, value_to_save);
      select * into saved_cell from workspace_database_data.cells
        where database_id = p_id and record_id = target_record.id and field_id = target_field.id;
      current_revision := coalesce(saved_cell.revision, 0);
      if value_to_save is not distinct from coalesce(saved_cell.value, 'null'::jsonb) then
        apply_change := false;
      elsif (p_operation->>'expectedRevision')::integer is distinct from current_revision then
        target_conflict := 'cell';
        apply_change := false;
      else
        -- Bound authored JSON so even a fully populated page remains comfortable
        -- to transfer through the editor's HTTP route.
        if octet_length(value_to_save::text) + coalesce((
          select sum(octet_length(c.value::text)) from workspace_database_data.cells c
          join workspace_database_data.fields f on f.database_id = c.database_id and f.id = c.field_id
          where c.database_id = p_id and c.record_id = target_record.id
            and c.field_id <> target_field.id and f.deleted_at is null
        ), 0) > 24000 then
          raise exception 'This record contains too much text. Try a shorter value' using errcode = '22023';
        end if;
        insert into workspace_database_data.cells(database_id, record_id, field_id, value, revision)
          values (p_id, target_record.id, target_field.id, value_to_save, current_revision + 1)
          on conflict (database_id, record_id, field_id) do update
            set value = excluded.value, revision = excluded.revision returning * into saved_cell;
        update workspace_database_data.records set revision = revision + 1
          where database_id = p_id and id = target_record.id;
      end if;
      cell_result := jsonb_build_object('value', coalesce(saved_cell.value, 'null'::jsonb),
        'revision', coalesce(saved_cell.revision, 0));
    when 'save-view' then
      perform workspace_database_data.validate_view(p_id, p_operation->'config');
      target_id := (p_operation->>'id')::uuid;
      if not exists (select 1 from workspace_database_data.views where database_id = p_id and id = target_id)
        and (select count(*) from workspace_database_data.views where database_id = p_id) >= 100 then
        raise exception 'A database can have at most 100 table views' using errcode = '23514';
      end if;
      insert into workspace_database_data.views (database_id, id, name, config)
        values (p_id, target_id, target_name, p_operation->'config')
        on conflict (database_id, id) do update set name = excluded.name, config = excluded.config;
    when 'delete-view' then
      delete from workspace_database_data.views where database_id = p_id and id = (p_operation->>'id')::uuid;
      if not found then raise exception 'Table view is unavailable' using errcode = 'P0002'; end if;
    else
      raise exception 'Invalid database operation' using errcode = '22023';
    end case;
  end if;

  if apply_change then
    update public.workspace_databases
      set revision = revision + 1, schema_revision = schema_revision + changes_schema::integer,
          updated_at = now(), name = item.name, folder_id = item.folder_id, deleted_at = item.deleted_at
      where id = p_id returning * into item;
  end if;
  response := workspace_database_data.result(item, target_conflict);
  if cell_result is not null then response := response || jsonb_build_object('cell', cell_result); end if;
  insert into workspace_database_data.receipts values ((select auth.uid()), p_request_id, fingerprint, response);
  return response;
end;
$$;

create function workspace_database_data.read_database(p_id uuid, p_offset integer, p_view_id uuid, p_trash boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  item public.workspace_databases;
  view_config jsonb;
  sort_id uuid;
  sort_direction text;
  filter_id uuid;
  filter_operator text;
  filter_value jsonb;
  snapshot_fields jsonb;
  snapshot_records jsonb;
  snapshot_views jsonb;
  has_more boolean;
begin
  perform admin_operations.assert_actor();
  if p_id is null or p_offset is null or p_offset < 0 or p_trash is null then
    raise exception 'Invalid database page' using errcode = '22023';
  end if;

  select * into item from public.workspace_databases where id = p_id;
  if not found then raise exception 'Database is unavailable' using errcode = 'P0002'; end if;

  if p_view_id is not null then
    select config into view_config from workspace_database_data.views where database_id = p_id and id = p_view_id;
    if not found then raise exception 'Table view is unavailable' using errcode = 'P0002'; end if;
    sort_id := (view_config#>>'{sort,fieldId}')::uuid;
    sort_direction := view_config#>>'{sort,direction}';
    filter_id := (view_config#>>'{filter,fieldId}')::uuid;
    filter_operator := view_config#>>'{filter,operator}';
    filter_value := view_config#>'{filter,value}';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'name', name, 'type', type, 'options', options) order by position, id
  ), '[]'::jsonb) into snapshot_fields
    from workspace_database_data.fields where database_id = p_id and deleted_at is null;
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'name', name, 'config', config) order by name, id
  ), '[]'::jsonb) into snapshot_views
    from workspace_database_data.views where database_id = p_id;

  with page as materialized (
    select r.*, row_number() over (order by
      case when sort_direction = 'asc' then nullif(sort_cell.value, 'null'::jsonb) end asc nulls last,
      case when sort_direction = 'desc' then nullif(sort_cell.value, 'null'::jsonb) end desc nulls last,
      r.created_at asc, r.id asc
    ) as position
    from workspace_database_data.records r
    left join workspace_database_data.cells sort_cell
      on sort_cell.database_id = p_id and sort_cell.record_id = r.id and sort_cell.field_id = sort_id
    left join workspace_database_data.cells filter_cell
      on filter_cell.database_id = p_id and filter_cell.record_id = r.id and filter_cell.field_id = filter_id
    where r.database_id = p_id and (r.deleted_at is not null) = p_trash
      and case filter_operator
        when 'equals' then coalesce(filter_cell.value, 'null'::jsonb) = filter_value
        when 'empty' then coalesce(filter_cell.value, 'null'::jsonb) = 'null'::jsonb
        when 'contains' then strpos(lower(filter_cell.value#>>'{}'), lower(filter_value#>>'{}')) > 0
        else true
      end
    order by position limit 101 offset p_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'revision', p.revision, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
    'cells', coalesce((
      select jsonb_object_agg(c.field_id, jsonb_build_object('value', c.value, 'revision', c.revision))
      from workspace_database_data.cells c
      join workspace_database_data.fields f on f.database_id = c.database_id and f.id = c.field_id
      where c.database_id = p_id and c.record_id = p.id and f.deleted_at is null
    ), '{}'::jsonb)
  ) order by p.position) filter (where p.position - p_offset <= 100), '[]'::jsonb), count(*) > 100
    into snapshot_records, has_more from page p;

  return jsonb_build_object(
    'database', jsonb_build_object(
      'id', item.id, 'name', item.name, 'folderId', item.folder_id, 'createdAt', item.created_at,
      'updatedAt', item.updated_at, 'deletedAt', item.deleted_at,
      'revision', item.revision, 'schemaRevision', item.schema_revision
    ),
    'fields', snapshot_fields, 'records', snapshot_records, 'views', snapshot_views, 'hasMore', has_more
  );
end;
$$;

-- Expose three invoker wrappers through PostgREST. The actor-checked definer
-- functions and all content tables stay in a non-exposed schema.
create function public.workspace_database_create(
  p_id uuid, p_name text, p_folder_id uuid default null, p_request_id uuid default null
)
returns jsonb language sql set search_path = '' as $$
  select workspace_database_data.create_database(p_id, p_name, p_folder_id, p_request_id);
$$;
create function public.workspace_database_change(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language sql set search_path = '' as $$
  select workspace_database_data.change_database(p_id, p_request_id, p_operation);
$$;
create function public.workspace_database_read(
  p_id uuid, p_offset integer default 0, p_view_id uuid default null, p_trash boolean default false
)
returns jsonb language sql stable set search_path = '' as $$
  select workspace_database_data.read_database(p_id, p_offset, p_view_id, p_trash);
$$;

revoke all on all functions in schema workspace_database_data from public, anon, authenticated;
grant execute on function workspace_database_data.create_database(uuid,text,uuid,uuid),
  workspace_database_data.change_database(uuid,uuid,jsonb),
  workspace_database_data.read_database(uuid,integer,uuid,boolean) to authenticated;
revoke all on function public.workspace_database_create(uuid,text,uuid,uuid),
  public.workspace_database_change(uuid,uuid,jsonb),
  public.workspace_database_read(uuid,integer,uuid,boolean) from public, anon, authenticated;
grant execute on function public.workspace_database_create(uuid,text,uuid,uuid),
  public.workspace_database_change(uuid,uuid,jsonb),
  public.workspace_database_read(uuid,integer,uuid,boolean) to authenticated;

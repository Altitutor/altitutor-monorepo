-- Check the same storage limits before Agent review and native Files writes.
create function workspace_database_data.assert_record_capacity(
  p_database uuid, p_record uuid, p_field uuid, p_value jsonb
) returns void language plpgsql set search_path = '' as $$
begin
  if octet_length(p_value::text) + coalesce((
    select sum(octet_length(cell.value::text)) from workspace_database_data.cells cell
    join workspace_database_data.fields field on field.database_id=cell.database_id and field.id=cell.field_id
    where cell.database_id=p_database and cell.record_id=p_record and cell.field_id<>p_field and field.deleted_at is null
  ),0)>24000 then
    raise exception 'This record contains too much text. Try a shorter value' using errcode='22023';
  end if;
end;
$$;
revoke all on function workspace_database_data.assert_record_capacity(uuid,uuid,uuid,jsonb) from public, anon, authenticated;

create function workspace_workbook_private.assert_cell_capacity(p_workbook uuid, p_added bigint)
returns void language plpgsql set search_path = '' as $$
begin
  if p_added>0 and p_added+(
    select count(*) from workspace_workbook_private.cells cell
    join workspace_workbook_private.sheets sheet on sheet.id=cell.sheet_id where sheet.workbook_id=p_workbook
  )>5000 then
    raise exception 'This workbook has reached its 5,000 cell changes limit' using errcode='23514';
  end if;
end;
$$;
revoke all on function workspace_workbook_private.assert_cell_capacity(uuid,bigint) from public, anon, authenticated;

create or replace function workspace_database_data.change_database_before_view_guards(p_id uuid, p_request_id uuid, p_operation jsonb)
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
    'add-field', 'add-formula-field', 'update-formula-field', 'rename-field', 'trash-field', 'save-view', 'delete-view'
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
    if operation in ('rename-database', 'add-field', 'add-formula-field', 'rename-field', 'save-view') then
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
    when 'add-formula-field' then
      perform workspace_database_data.validate_formula(p_id, p_operation->'formula');
      if (select count(*) from workspace_database_data.fields where database_id = p_id and deleted_at is null) >= 100 then
        raise exception 'A database can have at most 100 active fields' using errcode = '23514';
      end if;
      insert into workspace_database_data.fields(database_id, id, name, type, options, position, formula)
        values (
          p_id, (p_operation->>'id')::uuid, target_name, 'formula', '{}',
          (select coalesce(max(position), 0) + 1 from workspace_database_data.fields where database_id = p_id),
          p_operation->'formula'
        );
    when 'update-formula-field' then
      perform workspace_database_data.validate_formula(p_id, p_operation->'formula');
      update workspace_database_data.fields set formula = p_operation->'formula'
        where database_id = p_id and id = (p_operation->>'id')::uuid and type = 'formula' and deleted_at is null;
      if not found then raise exception 'Calculation column is unavailable' using errcode = 'P0002'; end if;
    when 'rename-field' then
      update workspace_database_data.fields set name = target_name
        where database_id = p_id and id = (p_operation->>'id')::uuid and deleted_at is null;
      if not found then raise exception 'Field is unavailable' using errcode = 'P0002'; end if;
    when 'trash-field' then
      target_id := (p_operation->>'id')::uuid;
      if exists (
        select 1 from workspace_database_data.fields f
        where f.database_id = p_id and f.deleted_at is null and f.type = 'formula'
          and (
            (f.formula#>>'{left,kind}' = 'field' and lower(f.formula#>>'{left,fieldId}') = target_id::text)
            or (f.formula#>>'{right,kind}' = 'field' and lower(f.formula#>>'{right,fieldId}') = target_id::text)
          )
      ) then
        raise exception 'Change or remove the formulas that use this column first' using errcode = '22023';
      end if;
      update workspace_database_data.fields set deleted_at = now()
        where database_id = p_id and id = target_id and deleted_at is null;
      if not found then raise exception 'Field is unavailable' using errcode = 'P0002'; end if;
      update workspace_database_data.views set config = config || jsonb_build_object(
        'sort', case when lower(config#>>'{sort,fieldId}') = target_id::text then 'null'::jsonb else config->'sort' end,
        'filter', case when lower(config#>>'{filter,fieldId}') = target_id::text then 'null'::jsonb else config->'filter' end
      ) || case when lower(config#>>'{layout,fieldId}') = target_id::text
        then '{"layout":{"type":"table"}}'::jsonb else '{}'::jsonb end
      where database_id = p_id and (
        lower(config#>>'{sort,fieldId}') = target_id::text or lower(config#>>'{filter,fieldId}') = target_id::text
        or lower(config#>>'{layout,fieldId}') = target_id::text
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
        perform workspace_database_data.assert_record_capacity(p_id, target_record.id, target_field.id, value_to_save);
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

create function workspace_workbook_private.assert_cell_batch(p_changes jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception 'Specify a batch of cells' using errcode = '22023';
  end if;
  if jsonb_array_length(p_changes) not between 1 and 5000 then
    raise exception 'Save between 1 and 5000 cells per change' using errcode = '22023';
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
      or (edit ? 'format' and not workspace_workbook_private.valid_cell_format(edit->'format'))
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
end;
$$;
revoke all on function workspace_workbook_private.assert_cell_batch(jsonb) from public, anon, authenticated;

create or replace function workspace_workbook_private.save_cells(
  p_workbook_id uuid, p_sheet_id uuid, p_changes jsonb, p_version bigint
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  conflict_cells jsonb;
  added_coordinates integer;
begin
  perform workspace_workbook_private.assert_cell_batch(p_changes);

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'row', edit."row", 'column', edit."column", 'input', saved.input,
      'version', coalesce(saved.version, 0)
    ) || case when coalesce(saved.format, '{}'::jsonb) = '{}'::jsonb then '{}'::jsonb
      else jsonb_build_object('format', saved.format) end
      order by edit."row", edit."column") filter (
      where edit."expectedVersion" is distinct from coalesce(saved.version, 0)
    ), '[]'::jsonb),
    count(*) filter (where saved.sheet_id is null)
  into conflict_cells, added_coordinates
  from jsonb_to_recordset(p_changes) as edit("row" integer, "column" integer, "expectedVersion" bigint)
  left join workspace_workbook_private.cells saved on saved.sheet_id = p_sheet_id
    and saved.row_number = edit."row" and saved.column_number = edit."column";
  if conflict_cells <> '[]'::jsonb then return conflict_cells; end if;

  perform workspace_workbook_private.assert_cell_capacity(p_workbook_id, added_coordinates);

  insert into workspace_workbook_private.cells (sheet_id, row_number, column_number, input, version, format)
    select p_sheet_id, edit."row", edit."column", edit.input, p_version,
      coalesce(edit.format, previous.format, '{}'::jsonb)
    from jsonb_to_recordset(p_changes) as edit("row" integer, "column" integer, input text, format jsonb)
    left join workspace_workbook_private.cells previous on previous.sheet_id = p_sheet_id
      and previous.row_number = edit."row" and previous.column_number = edit."column"
  on conflict (sheet_id, row_number, column_number)
    do update set input = excluded.input, version = excluded.version, format = excluded.format;
  return null;
end;
$$;

-- Calculated fields store bounded typed expressions, never executable code.
alter table workspace_database_data.fields
  add column formula jsonb,
  drop constraint fields_type_check,
  add constraint fields_type_check check (type in ('text', 'number', 'date', 'checkbox', 'select', 'url', 'file', 'formula')),
  add constraint database_formula_field_check check ((type = 'formula') = (formula is not null));

create function workspace_database_data.validate_formula(p_database_id uuid, p_formula jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  operand jsonb;
begin
  if jsonb_typeof(p_formula) is distinct from 'object'
    or coalesce(p_formula->>'operator', '') not in ('add', 'subtract', 'multiply', 'divide') then
    raise exception 'Choose a supported calculation' using errcode = '22023';
  end if;
  foreach operand in array array[p_formula->'left', p_formula->'right'] loop
    if jsonb_typeof(operand) is distinct from 'object' then
      raise exception 'Choose two calculation operands' using errcode = '22023';
    end if;
    case operand->>'kind'
      when 'constant' then
        if jsonb_typeof(operand->'value') is distinct from 'number'
          or abs((operand->>'value')::numeric) > 9007199254740991 then
          raise exception 'Enter a valid calculation number' using errcode = '22023';
        end if;
      when 'field' then
        if not exists (
          select 1 from workspace_database_data.fields f where f.database_id = p_database_id
            and f.id = (operand->>'fieldId')::uuid and f.type = 'number' and f.deleted_at is null
        ) then
          raise exception 'Choose a current number column for the calculation' using errcode = '22023';
        end if;
      else raise exception 'Choose a number column or a constant' using errcode = '22023';
    end case;
  end loop;
end;
$$;

create function workspace_database_data.formula_operand_value(p_database_id uuid, p_record_id uuid, p_operand jsonb)
returns numeric language sql stable set search_path = '' as $$
  select case p_operand->>'kind'
    when 'constant' then (p_operand->>'value')::numeric
    when 'field' then (
      select (c.value#>>'{}')::numeric
      from workspace_database_data.cells c
      join workspace_database_data.fields f on f.database_id = c.database_id and f.id = c.field_id
      where c.database_id = p_database_id and c.record_id = p_record_id and c.field_id = (p_operand->>'fieldId')::uuid
        and f.deleted_at is null and f.type = 'number' and jsonb_typeof(c.value) = 'number'
    )
  end;
$$;

create function workspace_database_data.calculate_value(p_database_id uuid, p_record_id uuid, p_formula jsonb)
returns jsonb language plpgsql stable strict set search_path = '' as $$
declare
  lvalue numeric := workspace_database_data.formula_operand_value(p_database_id, p_record_id, p_formula->'left');
  rvalue numeric := workspace_database_data.formula_operand_value(p_database_id, p_record_id, p_formula->'right');
  answer numeric;
begin
  if lvalue is null or rvalue is null then return null; end if;
  answer := case p_formula->>'operator'
    when 'add' then lvalue + rvalue
    when 'subtract' then lvalue - rvalue
    when 'multiply' then lvalue * rvalue
    when 'divide' then lvalue / nullif(rvalue, 0)
  end;
  if abs(answer) > 9007199254740991 then return null; end if;
  return to_jsonb(trim_scale(round(answer, 8)));
exception when numeric_value_out_of_range then return null;
end;
$$;

revoke all on function workspace_database_data.validate_formula(uuid,jsonb),
  workspace_database_data.formula_operand_value(uuid,uuid,jsonb),
  workspace_database_data.calculate_value(uuid,uuid,jsonb) from public, anon, authenticated;

create or replace function workspace_database_data.validate_cell(
  p_field workspace_database_data.fields, p_value jsonb
) returns void language plpgsql set search_path = '' as $$
declare
  value_type text := jsonb_typeof(p_value);
  text_value text := p_value #>> '{}';
begin
  if p_field.type = 'formula' then
    raise exception 'Calculation cells are read-only' using errcode = '22023';
  end if;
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

create or replace function workspace_database_data.validate_view(p_database_id uuid, p_config jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  config_sort jsonb := p_config->'sort';
  config_filter jsonb := p_config->'filter';
  filter_field workspace_database_data.fields;
  layout jsonb := p_config->'layout';
begin
  if jsonb_typeof(p_config) is distinct from 'object' or not (p_config ?& array['sort','filter']) then
    raise exception 'Invalid table view' using errcode = '22023';
  end if;
  if layout is not null then
    if jsonb_typeof(layout) <> 'object' or coalesce(layout->>'type', '') not in ('table', 'board', 'timeline') then
      raise exception 'Choose a supported view layout' using errcode = '22023';
    end if;
    if layout->>'type' <> 'table' and not exists (
      select 1 from workspace_database_data.fields f
      where f.database_id = p_database_id and f.id = (layout->>'fieldId')::uuid and f.deleted_at is null
        and f.type = case layout->>'type' when 'board' then 'select' else 'date' end
    ) then
      raise exception 'Choose a current column for this layout' using errcode = '22023';
    end if;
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
    if filter_field.type = 'formula' then
      if jsonb_typeof(config_filter->'value') is distinct from 'number' then
        raise exception 'Enter a number to filter a calculation' using errcode = '22023';
      end if;
    else
      perform workspace_database_data.validate_cell(filter_field, config_filter->'value');
    end if;
  elsif config_filter->>'operator' = 'contains'
    and (filter_field.type not in ('text','url','select')
      or jsonb_typeof(config_filter->'value') <> 'string'
      or length(config_filter->>'value') not between 1 and 100) then
    raise exception 'Contains needs a short text value' using errcode = '22023';
  end if;
end;
$$;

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

create or replace function workspace_database_data.read_database(
  p_id uuid, p_offset integer, p_view_id uuid, p_trash boolean,
  p_search text, p_config jsonb, p_record_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  item public.workspace_databases;
  view_config jsonb;
  sort_id uuid;
  sort_direction text;
  filter_id uuid;
  filter_operator text;
  filter_value jsonb;
  sort_formula jsonb;
  filter_formula jsonb;
  timeline_month text := p_config->>'month';
  timeline_field uuid;
  month_start date;
  month_end date;
  snapshot_fields jsonb;
  snapshot_records jsonb;
  snapshot_views jsonb;
  has_more boolean;
begin
  perform admin_operations.assert_actor();
  if p_id is null or p_offset is null or p_offset < 0 or p_trash is null
    or length(p_search) > 150 or octet_length(p_config::text) > 12000 then
    raise exception 'Invalid database page' using errcode = '22023';
  end if;

  select * into item from public.workspace_databases where id = p_id;
  if not found then raise exception 'Database is unavailable' using errcode = 'P0002'; end if;

  if p_view_id is not null then
    select config into view_config from workspace_database_data.views where database_id = p_id and id = p_view_id;
  end if;
  if p_config is not null then
    if jsonb_typeof(p_config) <> 'object' or (
      not (p_config ?& array['sort','filter']) and (not p_config ? 'month' or p_config - 'month' <> '{}'::jsonb)
    ) then
      raise exception 'Invalid table view' using errcode = '22023';
    end if;
    if p_config ? 'month' then
      if jsonb_typeof(p_config->'month') is distinct from 'string'
        or timeline_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or left(timeline_month, 4) = '0000' then
        raise exception 'Choose a valid timeline month' using errcode = '22023';
      end if;
    end if;
    if p_config ?& array['sort','filter'] then
      view_config := p_config - 'month';
    end if;
  end if;
  if timeline_month is not null and not p_trash and p_record_id is null and view_config#>>'{layout,type}' = 'timeline' then
    select id into timeline_field from workspace_database_data.fields
    where database_id = p_id and id = (view_config#>>'{layout,fieldId}')::uuid and type = 'date' and deleted_at is null;
    month_start := (timeline_month || '-01')::date;
    month_end := (month_start + interval '1 month')::date;
  end if;
  if view_config is not null and p_record_id is null then
    sort_id := (view_config#>>'{sort,fieldId}')::uuid;
    sort_direction := view_config#>>'{sort,direction}';
    filter_id := (view_config#>>'{filter,fieldId}')::uuid;
    filter_operator := view_config#>>'{filter,operator}';
    filter_value := view_config#>'{filter,value}';
    -- Temporary filters may name a field removed by a concurrent editor.
    if filter_id is not null and not exists (
      select 1 from workspace_database_data.fields
      where database_id = p_id and id = filter_id and deleted_at is null
    ) then
      filter_operator := null;
    end if;
    if sort_id is not null and not exists (
      select 1 from workspace_database_data.fields
      where database_id = p_id and id = sort_id and deleted_at is null
    ) then
      sort_id := null;
    end if;
  end if;

  select formula into sort_formula from workspace_database_data.fields where database_id = p_id and id = sort_id;
  select formula into filter_formula from workspace_database_data.fields where database_id = p_id and id = filter_id;

  select coalesce(jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object('id', id, 'name', name, 'type', type, 'options', options, 'formula', formula)) order by position, id
  ), '[]'::jsonb) into snapshot_fields
    from workspace_database_data.fields where database_id = p_id and deleted_at is null;
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'name', name, 'config', config) order by name, id
  ), '[]'::jsonb) into snapshot_views
    from workspace_database_data.views where database_id = p_id;

  with page as materialized (
    select r.*, row_number() over (order by
      case when timeline_field is not null then timeline_value.day is null end asc,
      case when sort_direction = 'asc' then nullif(sort_result.value, 'null'::jsonb) end asc nulls last,
      case when sort_direction = 'desc' then nullif(sort_result.value, 'null'::jsonb) end desc nulls last,
      r.created_at asc, r.id asc
    ) as position
    from workspace_database_data.records r
    left join workspace_database_data.cells sort_cell
      on sort_cell.database_id = p_id and sort_cell.record_id = r.id and sort_cell.field_id = sort_id
    left join workspace_database_data.cells filter_cell
      on filter_cell.database_id = p_id and filter_cell.record_id = r.id and filter_cell.field_id = filter_id
    left join workspace_database_data.cells timeline_cell
      on timeline_cell.database_id = p_id and timeline_cell.record_id = r.id and timeline_cell.field_id = timeline_field
    cross join lateral (
      select case when timeline_cell.field_id = timeline_field then (timeline_cell.value#>>'{}')::date end as day
    ) timeline_value
    cross join lateral (select coalesce(workspace_database_data.calculate_value(p_id,r.id,sort_formula),sort_cell.value) as value) sort_result
    cross join lateral (select coalesce(workspace_database_data.calculate_value(p_id,r.id,filter_formula),filter_cell.value) as value) filter_result
    where r.database_id = p_id and (r.deleted_at is not null) = p_trash
      and (p_record_id is null or r.id = p_record_id)
      and (timeline_field is null or timeline_value.day is null or (timeline_value.day >= month_start and timeline_value.day < month_end))
      and (
        p_record_id is not null or nullif(btrim(p_search), '') is null
        or exists (
          select 1
          from (
            select c.value from workspace_database_data.cells c
            join workspace_database_data.fields f on f.database_id = c.database_id and f.id = c.field_id
            where c.database_id = p_id and c.record_id = r.id and f.deleted_at is null and f.type <> 'file'
            union all
            select workspace_database_data.calculate_value(p_id, r.id, f.formula)
            from workspace_database_data.fields f
            where f.database_id = p_id and f.type = 'formula' and f.deleted_at is null
          ) search_result
          where strpos(lower(case
            when search_result.value = 'true'::jsonb then 'yes true'
            when search_result.value = 'false'::jsonb then 'no false'
            else search_result.value#>>'{}'
          end), lower(btrim(p_search))) > 0
        )
      )
      and case filter_operator
        when 'equals' then coalesce(filter_result.value, 'null'::jsonb) = filter_value
        when 'empty' then coalesce(filter_result.value, 'null'::jsonb) = 'null'::jsonb
        when 'contains' then strpos(lower(filter_result.value#>>'{}'), lower(filter_value#>>'{}')) > 0
        else true
      end
    order by position limit 101 offset p_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'revision', p.revision, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
    'cells', coalesce((
      select jsonb_object_agg(f.id, jsonb_build_object(
        'value', coalesce(workspace_database_data.calculate_value(p_id,p.id,f.formula),c.value),
        'revision', coalesce(c.revision, p.revision)
      ))
      from workspace_database_data.fields f
      left join workspace_database_data.cells c on c.database_id = f.database_id and c.field_id = f.id and c.record_id = p.id
      where f.database_id = p_id and f.deleted_at is null and (c.field_id is not null or f.formula is not null)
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

-- Preserve new layouts when clients written for table-only views update a filter or sort.
create or replace function workspace_database_data.change_database(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := p_operation->>'type';
  target_id uuid;
  target_name text;
  target_config jsonb;
  saved_layout jsonb;
  fingerprint bytea;
  response jsonb;
  item public.workspace_databases;
begin
  if operation is null or operation not in ('save-view', 'rename-view', 'update-view') then
    return workspace_database_data.change_database_before_view_guards(p_id, p_request_id, p_operation);
  end if;

  perform admin_operations.assert_actor();
  if p_id is null or jsonb_typeof(p_operation) is distinct from 'object'
    or octet_length(p_operation::text) > 64000 then
    raise exception 'Invalid database operation' using errcode = '22023';
  end if;

  fingerprint := sha256(convert_to(jsonb_build_array('change', p_id, p_operation)::text, 'UTF8'));
  response := workspace_database_data.replay(p_request_id, fingerprint);
  if response is not null then return response; end if;

  select * into item from public.workspace_databases where id = p_id for update;
  if not found or item.deleted_at is not null then
    raise exception 'Database is unavailable' using errcode = 'P0002';
  end if;
  if (p_operation->>'expectedSchemaRevision')::integer is distinct from item.schema_revision then
    response := workspace_database_data.result(item, 'schema');
  else
    target_id := (p_operation->>'id')::uuid;
    if target_id is null then
      raise exception 'Choose a database view' using errcode = '22023';
    end if;
    if operation in ('save-view', 'rename-view') then
      target_name := btrim(p_operation->>'name');
      if target_name is null or length(target_name) not between 1 and 160 then
        raise exception 'Enter a name between 1 and 160 characters' using errcode = '22023';
      end if;
    end if;
    if operation in ('save-view', 'update-view') then
      target_config := p_operation->'config';
      if operation = 'update-view' and not target_config ? 'layout' then
        select config->'layout' into saved_layout from workspace_database_data.views where database_id = p_id and id = target_id;
        if saved_layout is not null then
          target_config := target_config || jsonb_build_object('layout', saved_layout);
        end if;
      end if;
      perform workspace_database_data.validate_view(p_id, target_config);
    end if;

    case operation
      when 'save-view' then
        if (select count(*) from workspace_database_data.views where database_id = p_id) >= 100 then
          raise exception 'A database can have at most 100 table views' using errcode = '23514';
        end if;
        insert into workspace_database_data.views (database_id, id, name, config)
          values (p_id, target_id, target_name, target_config);
      when 'rename-view' then
        update workspace_database_data.views set name = target_name
          where database_id = p_id and id = target_id;
        if not found then raise exception 'Table view is unavailable' using errcode = 'P0002'; end if;
      when 'update-view' then
        update workspace_database_data.views set config = target_config
          where database_id = p_id and id = target_id;
        if not found then raise exception 'Table view is unavailable' using errcode = 'P0002'; end if;
    end case;

    update public.workspace_databases
      set revision = revision + 1, schema_revision = schema_revision + 1, updated_at = now()
      where id = p_id returning * into item;
    response := workspace_database_data.result(item);
  end if;

  insert into workspace_database_data.receipts values ((select auth.uid()), p_request_id, fingerprint, response);
  return response;
end;
$$;

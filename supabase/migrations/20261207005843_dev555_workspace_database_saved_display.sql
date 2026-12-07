-- Compose standard toolbar conditions before record pagination. The existing private
-- reader still owns authentication, scoped field/record lookup, and snapshot assembly.
create function workspace_database_data.validate_conditions(conditions jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  condition jsonb;
begin
  if conditions is null then return; end if;
  if jsonb_typeof(conditions) <> 'array' or jsonb_array_length(conditions) > 16 then
    raise exception 'Choose valid database conditions' using errcode = '22023';
  end if;
  for condition in select value from jsonb_array_elements(conditions)
  loop
    if jsonb_typeof(condition) <> 'object'
      or coalesce(condition->>'fieldKey', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(condition->>'operator', '') not in ('contains','equals','not_contains','any','all','none')
      or jsonb_typeof(condition->'values') is distinct from 'array' then
      raise exception 'Choose a valid field, operator and filter values' using errcode = '22023';
    end if;
    if jsonb_array_length(condition->'values') not between 1 and 25 or exists (
      select 1 from jsonb_array_elements(condition->'values') as entry
      where jsonb_typeof(entry) <> 'string' or length(btrim(entry#>>'{}')) not between 1 and 200
    ) then
      raise exception 'Choose valid filter values' using errcode = '22023';
    end if;
  end loop;
end;
$$;
revoke all on function workspace_database_data.validate_conditions(jsonb) from public, anon, authenticated;

create function workspace_database_data.matches_view_condition(cell_value jsonb, cell_text text, operator text, candidates jsonb)
returns boolean language sql immutable set search_path = '' as $$
  with comparisons as (
    select candidate,
      case jsonb_typeof(cell_value)
        when 'array' then cell_value ? candidate
        when 'object' then cell_value->>'id' = candidate
        else cell_value#>>'{}' = candidate
      end as selected,
      coalesce(strpos(lower(cell_text), lower(candidate)) > 0, false) as contains_text
    from jsonb_array_elements_text(candidates) as options(candidate)
  )
  select case operator
    when 'equals' then exists(select 1 from comparisons where lower(cell_text) = lower(candidate))
    when 'contains' then exists(select 1 from comparisons where contains_text)
    when 'not_contains' then not exists(select 1 from comparisons where contains_text)
    when 'any' then exists(select 1 from comparisons where selected)
    when 'all' then not exists(select 1 from comparisons where selected is not true)
    when 'none' then not exists(select 1 from comparisons where selected)
    else false
  end;
$$;
revoke all on function workspace_database_data.matches_view_condition(jsonb,text,text,jsonb) from public, anon, authenticated;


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
  if p_config ? 'groupBy' and jsonb_typeof(p_config->'groupBy') <> 'null' and not exists (
    select 1 from workspace_database_data.fields
    where database_id = p_database_id and id = (p_config->>'groupBy')::uuid and deleted_at is null
  ) then
    raise exception 'Choose a current field to group this view' using errcode = '22023';
  end if;
  if p_config ? 'visibleColumns' then
    if jsonb_typeof(p_config->'visibleColumns') <> 'array' or jsonb_array_length(p_config->'visibleColumns') > 150 then
      raise exception 'Choose valid visible properties' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements_text(p_config->'visibleColumns') as selection(field_id)
      where not exists (select 1 from workspace_database_data.fields f
        where f.database_id = p_database_id and f.id = selection.field_id::uuid and f.deleted_at is null)
    ) then
      raise exception 'Choose current fields to display' using errcode = '22023';
    end if;
  end if;
  perform workspace_database_data.validate_conditions(p_config->'conditions');
  if exists (
    select 1 from jsonb_array_elements(p_config->'conditions') as condition
    where not exists (select 1 from workspace_database_data.fields f
      where f.database_id = p_database_id and f.id = (condition->>'fieldKey')::uuid and f.deleted_at is null)
  ) then
    raise exception 'Choose current fields to filter' using errcode = '22023';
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


create or replace function workspace_database_data.read_database_before_editor_extensions(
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
  view_conditions jsonb;
  group_id uuid;
  group_formula jsonb;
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
    view_conditions := view_config->'conditions';
    if not p_trash and coalesce(view_config#>>'{layout,type}', 'table') = 'table' then
      select id, formula into group_id, group_formula from workspace_database_data.fields
      where database_id = p_id and id = (view_config->>'groupBy')::uuid and deleted_at is null;
    end if;
    perform workspace_database_data.validate_conditions(view_conditions);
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
      nullif(coalesce(workspace_database_data.calculate_value(p_id,r.id,group_formula),group_cell.value), 'null'::jsonb) asc nulls first,
      case when sort_direction = 'asc' then nullif(sort_result.value, 'null'::jsonb) end asc nulls last,
      case when sort_direction = 'desc' then nullif(sort_result.value, 'null'::jsonb) end desc nulls last,
      r.created_at asc, r.id asc
    ) as position
    from workspace_database_data.records r
    left join workspace_database_data.cells group_cell
      on group_cell.database_id = p_id and group_cell.record_id = r.id and group_cell.field_id = group_id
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
      and not exists (
        select 1
        from jsonb_array_elements(view_conditions) as condition
        join workspace_database_data.fields condition_field
          on condition_field.database_id = p_id and condition_field.id = (condition->>'fieldKey')::uuid
          and condition_field.deleted_at is null
        left join workspace_database_data.cells condition_cell on condition_cell.database_id = p_id
          and condition_cell.field_id = condition_field.id and condition_cell.record_id = r.id
        cross join lateral (
          select coalesce(workspace_database_data.calculate_value(p_id,r.id,condition_field.formula), condition_cell.value) as value
        ) condition_value
        cross join lateral (
          select case when condition_field.type in ('select','multiselect') and condition->>'operator' in ('any','all','none')
            then (select jsonb_agg(option) from jsonb_array_elements_text(condition->'values') as choices(option)
                  where option = any(condition_field.options))
            else condition->'values' end as candidates
        ) current_choices
        where current_choices.candidates is not null
          and not workspace_database_data.matches_view_condition(condition_value.value,
          case when condition_field.type in ('entity','entities','file') and condition_value.value <> 'null'::jsonb
            then workspace_database_data.column_text(condition_value.value, condition_field.type)
            else condition_value.value#>>'{}' end,
          condition->>'operator', current_choices.candidates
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


create or replace function workspace_database_data.change_database_before_editor_extensions(p_id uuid, p_request_id uuid, p_operation jsonb)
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
    response := workspace_database_data.change_database_before_view_guards(p_id, p_request_id, p_operation);
    if operation = 'trash-field' and response->>'status' = 'saved' then
      target_id := (p_operation->>'id')::uuid;
      update workspace_database_data.views v
      set config = v.config
        || case when lower(v.config->>'groupBy') = target_id::text then '{"groupBy":null}'::jsonb else '{}'::jsonb end
        || case when v.config ? 'visibleColumns' then jsonb_build_object('visibleColumns', coalesce((
          select jsonb_agg(column_id order by position)
          from jsonb_array_elements_text(v.config->'visibleColumns') with ordinality as columns(column_id, position)
          where lower(column_id) <> target_id::text
        ), '[]'::jsonb)) else '{}'::jsonb end
        || case when v.config ? 'conditions' then jsonb_build_object('conditions', coalesce((
          select jsonb_agg(condition order by position)
          from jsonb_array_elements(v.config->'conditions') with ordinality as filters(condition, position)
          where lower(condition->>'fieldKey') <> target_id::text
        ), '[]'::jsonb)) else '{}'::jsonb end
      where v.database_id = p_id and (
        lower(v.config->>'groupBy') = target_id::text
        or exists (select 1 from jsonb_array_elements_text(v.config->'visibleColumns') as columns(column_id)
          where lower(column_id) = target_id::text)
        or exists (select 1 from jsonb_array_elements(v.config->'conditions') as condition
          where lower(condition->>'fieldKey') = target_id::text)
      );
    end if;
    return response;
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
    if operation in ('save-view', 'rename-view') or (operation = 'update-view' and p_operation ? 'name') then
      target_name := btrim(p_operation->>'name');
      if target_name is null or length(target_name) not between 1 and 160 then
        raise exception 'Enter a name between 1 and 160 characters' using errcode = '22023';
      end if;
    end if;
    if operation in ('save-view', 'update-view') then
      target_config := p_operation->'config';
      if operation = 'update-view' and not target_config ? 'layout' then
        select config - 'sort' - 'filter' into saved_layout
        from workspace_database_data.views where database_id = p_id and id = target_id;
        target_config := coalesce(saved_layout, '{}'::jsonb) || target_config;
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
        update workspace_database_data.views set config = target_config, name = coalesce(target_name, name)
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

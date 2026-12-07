alter table workspace_database_data.fields
  add column entity_type text,
  add column option_colors jsonb not null default '{}'::jsonb check (jsonb_typeof(option_colors) = 'object'),
  drop constraint fields_type_check,
  add constraint fields_type_check check (type in ('text', 'number', 'date', 'checkbox', 'select', 'multiselect', 'url', 'file', 'formula', 'entity', 'entities')),
  add constraint database_field_entity_type_check check (
    (type in ('entity', 'entities')) = (entity_type is not null)
    and (entity_type is null or entity_type in (
      'email', 'message', 'student', 'staff', 'parent', 'class', 'session', 'subject', 'task', 'issue',
      'project', 'topic', 'file', 'note', 'invoice', 'adminShift', 'tutorLog'
    ))
  );

create function workspace_database_data.validate_reference(p_type text, p_value jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare
  reference_id text := p_value->>'id';
  reference_kind text := p_value->>'kind';
begin
  if jsonb_typeof(p_value) is distinct from 'object'
    or p_value - 'id' - 'label' - 'kind' <> '{}'::jsonb
    or jsonb_typeof(p_value->'id') is distinct from 'string'
    or length(reference_id) not between 1 and 512
    or jsonb_typeof(p_value->'label') is distinct from 'string'
    or length(btrim(p_value->>'label')) not between 1 and 200
    or (p_value ? 'kind' and (p_type <> 'file' or coalesce(reference_kind, '') not in ('workspace-file', 'file', 'note'))) then
    raise exception 'Choose a valid linked record' using errcode = '22023';
  end if;
  if p_type = 'file' and reference_kind is distinct from 'file' then
    if not exists (
      select 1 from public.vadmin_workspace_items
      where id = reference_id::uuid and kind = case when reference_kind = 'note' then 'document' else 'file' end and deleted_at is null
    ) then
      raise exception 'That linked item is unavailable' using errcode = '22023';
    end if;
    return;
  end if;
  perform admin_operations.validate_references(
    jsonb_build_array(jsonb_build_object('type', 'mention', 'attrs', jsonb_build_object('type', p_type, 'id', reference_id))),
    null, false
  );
end;
$$;

alter function workspace_database_data.validate_cell(workspace_database_data.fields,jsonb) rename to validate_cell_before_entity_columns;

create function workspace_database_data.validate_cell(p_field workspace_database_data.fields, p_value jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  reference jsonb;
begin
  if p_field.type = 'multiselect' then
    if jsonb_typeof(p_value) = 'null' then return; end if;
    if jsonb_typeof(p_value) is distinct from 'array' then raise exception 'Choose valid column options' using errcode = '22023'; end if;
    if jsonb_array_length(p_value) not between 1 and 100
      or exists (select 1 from jsonb_array_elements(p_value) as values_(option)
         where jsonb_typeof(option) <> 'string' or not ((option#>>'{}') = any(p_field.options)))
      or (select count(distinct option) from jsonb_array_elements(p_value) as choices(option)) <> jsonb_array_length(p_value) then
      raise exception 'Choose valid, distinct column options' using errcode = '22023';
    end if;
    return;
  end if;
  if p_field.type not in ('entity', 'entities') then
    perform workspace_database_data.validate_cell_before_entity_columns(p_field, p_value);
    return;
  end if;
  if jsonb_typeof(p_value) = 'null' then return; end if;
  if p_field.type = 'entity' then
    perform workspace_database_data.validate_reference(p_field.entity_type, p_value);
    return;
  end if;
  if jsonb_typeof(p_value) is distinct from 'array' then
    raise exception 'Choose one or more linked records' using errcode = '22023';
  end if;
  if jsonb_array_length(p_value) not between 1 and 25 or
    (select count(distinct case when p_field.entity_type = 'email' then item->>'id' else lower(item->>'id') end) from jsonb_array_elements(p_value) as choices(item)) <> jsonb_array_length(p_value) then
    raise exception 'Choose up to 25 unique linked records' using errcode = '22023';
  end if;
  for reference in select item from jsonb_array_elements(p_value) as choices(item) loop
    perform workspace_database_data.validate_reference(p_field.entity_type, reference);
  end loop;
end;
$$;

create function workspace_database_data.column_text(p_value jsonb, p_type text)
returns text language sql stable set search_path = '' as $$
  select case p_type
    when 'entity' then p_value->>'label'
    when 'entities' then (
      select string_agg(item->>'label', ', ' order by position)
      from jsonb_array_elements(p_value) with ordinality as choices(item, position)
    )
    when 'multiselect' then (
      select string_agg(option, ', ' order by position)
      from jsonb_array_elements_text(p_value) with ordinality as choices(option, position)
    )
    when 'file' then coalesce((
      select item.name from public.vadmin_workspace_items item where item.id::text = p_value#>>'{}'
        and item.kind in ('file', 'document')
    ), p_value#>>'{}')
    when 'checkbox' then case when p_value = 'true'::jsonb then 'Yes' else 'No' end
    else p_value#>>'{}'
  end;
$$;

alter function workspace_database_data.change_database(uuid,uuid,jsonb) rename to change_database_before_editor_extensions;
revoke all on function workspace_database_data.change_database_before_editor_extensions(uuid,uuid,jsonb) from public, anon, authenticated;

create function workspace_database_data.change_database(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := p_operation->>'type';
  item public.workspace_databases;
  target workspace_database_data.fields;
  other workspace_database_data.fields;
  source workspace_database_data.records;
  target_id uuid := (p_operation->>'id')::uuid;
  column_settings jsonb := p_operation->'column';
  column_type text := column_settings->>'fieldType';
  column_entity text := column_settings->>'entityType';
  column_formula jsonb := column_settings->'formula';
  column_options text[];
  column_colors jsonb;
  option_name text := btrim(p_operation->>'option');
  color_name text := p_operation->>'color';
  option_list jsonb := p_operation->'options';
  value_to_save jsonb := p_operation->'value';
  saved_cell workspace_database_data.cells;
  cell_result jsonb;
  current_revision integer;
  column_name text;
  column_position integer;
  direction text := p_operation->>'direction';
  fingerprint bytea;
  response jsonb;
begin
  if operation is null or operation not in ('insert-field', 'change-field', 'move-field', 'duplicate-record', 'edit-select-options', 'create-select-option') then
    return workspace_database_data.change_database_before_editor_extensions(p_id,p_request_id,p_operation);
  end if;
  perform admin_operations.assert_actor();
  if p_id is null or target_id is null or jsonb_typeof(p_operation) is distinct from 'object'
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
  if operation <> 'duplicate-record' and (p_operation->>'expectedSchemaRevision')::integer is distinct from item.schema_revision then
    response := workspace_database_data.result(item, 'schema');
  elsif operation = 'duplicate-record' then
    select * into source from workspace_database_data.records
      where database_id = p_id and id = (p_operation->>'recordId')::uuid and deleted_at is null;
    if not found then raise exception 'Record is unavailable' using errcode = 'P0002'; end if;
    if (p_operation->>'expectedRecordRevision')::integer is distinct from source.revision then
      response := workspace_database_data.result(item, 'record');
    else
      insert into workspace_database_data.records(database_id, id) values (p_id, target_id);
      insert into workspace_database_data.cells(database_id, record_id, field_id, value, revision)
        select c.database_id, target_id, c.field_id, c.value, 1
        from workspace_database_data.cells c
        join workspace_database_data.fields f on f.database_id = c.database_id and f.id = c.field_id
        where c.database_id = p_id and c.record_id = source.id and f.deleted_at is null;
    end if;
  else
    if operation in ('insert-field', 'change-field') then
      if jsonb_typeof(column_settings) is distinct from 'object'
        or coalesce(column_type, '') not in ('text', 'number', 'date', 'checkbox', 'select', 'multiselect', 'url', 'file', 'formula', 'entity', 'entities')
        or jsonb_typeof(column_settings->'options') is distinct from 'array'
        or (column_type in ('entity','entities')) is distinct from (column_entity is not null)
        or (column_entity is not null and column_entity not in ('email', 'message', 'student', 'staff', 'parent', 'class',
          'session', 'subject', 'task', 'issue', 'project', 'topic', 'file', 'note', 'invoice', 'adminShift', 'tutorLog'))
        or (column_type = 'formula') is distinct from (column_formula is not null) then
        raise exception 'Choose valid column settings' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_array_elements(column_settings->'options') as choices(option)
        where jsonb_typeof(option) <> 'string' or length(btrim(option#>>'{}')) not between 1 and 100) then
        raise exception 'Enter valid select options' using errcode = '22023';
      end if;
      select coalesce(array_agg(btrim(option) order by position), '{}'::text[]) into column_options
        from jsonb_array_elements_text(column_settings->'options') with ordinality as choices(option, position);
      if cardinality(column_options) > 100
        or (select count(distinct option) from unnest(column_options) as choices(option)) <> cardinality(column_options)
        or (column_type not in ('select','multiselect') and cardinality(column_options) <> 0) then
        raise exception 'Enter up to 100 distinct choices for a select column' using errcode = '22023';
      end if;
      if column_type = 'formula' then perform workspace_database_data.validate_formula(p_id, column_formula); end if;
    end if;
    if operation = 'insert-field' then
      column_name := btrim(p_operation->>'name');
      if column_name is null or length(column_name) not between 1 and 160 then
        raise exception 'Enter a valid column name' using errcode = '22023';
      end if;
      if (select count(*) from workspace_database_data.fields where database_id = p_id and deleted_at is null) >= 100 then
        raise exception 'A database can have at most 100 active fields' using errcode = '22023';
      end if;
      if jsonb_typeof(p_operation->'anchor') = 'object' then
        if coalesce(p_operation#>>'{anchor,side}', '') not in ('before', 'after') then
          raise exception 'Choose which side to insert the column' using errcode = '22023';
        end if;
        select position into column_position from workspace_database_data.fields where database_id = p_id
          and id = (p_operation#>>'{anchor,fieldId}')::uuid and deleted_at is null;
        if not found then raise exception 'The adjacent column is unavailable' using errcode = 'P0002'; end if;
        if p_operation#>>'{anchor,side}' = 'after' then column_position := column_position + 1; end if;
        update workspace_database_data.fields set position = position + 1 where database_id = p_id and position >= column_position;
      else
        select coalesce(max(position), 0) + 1 into column_position from workspace_database_data.fields where database_id = p_id;
      end if;
      insert into workspace_database_data.fields(database_id, id, name, type, entity_type, options, position, formula)
        values (p_id, target_id, column_name, column_type, column_entity, column_options, column_position, column_formula);
    else
      select * into target from workspace_database_data.fields where database_id = p_id and id = target_id and deleted_at is null;
      if not found then raise exception 'Column is unavailable' using errcode = 'P0002'; end if;
      if operation in ('edit-select-options', 'create-select-option') and target.type not in ('select', 'multiselect') then
        raise exception 'This column no longer accepts options' using errcode = '22023';
      end if;
      if operation = 'edit-select-options' then
        if jsonb_typeof(option_list) is distinct from 'array' then
          raise exception 'Choose valid column options' using errcode = '22023';
        end if;
        if jsonb_array_length(option_list) > 100 or exists (
          select 1 from jsonb_array_elements(option_list) options(option)
          where jsonb_typeof(option) <> 'object'
            or jsonb_typeof(option->'label') is distinct from 'string'
            or length(btrim(option->>'label')) not between 1 and 100
            or btrim(option->>'label') is distinct from option->>'label'
            or coalesce(option->>'color', '') not in ('gray','red','orange','amber','green','teal','blue','violet','pink')
            or not option ? 'previousLabel'
            or jsonb_typeof(option->'previousLabel') not in ('string', 'null')
            or (option->>'previousLabel' is not null and not (option->>'previousLabel' = any(target.options)))
        ) or (select count(distinct option->>'label') from jsonb_array_elements(option_list) options(option)) <> jsonb_array_length(option_list)
          or (select count(option->>'previousLabel') <> count(distinct option->>'previousLabel') from jsonb_array_elements(option_list) options(option))
        then
          raise exception 'Choose up to 100 distinct options and supported colors' using errcode = '22023';
        end if;
        select coalesce(array_agg(option->>'label' order by position), '{}'::text[]),
          coalesce(jsonb_object_agg(option->>'label', option->>'color'), '{}'::jsonb)
        into column_options, column_colors
        from jsonb_array_elements(option_list) with ordinality options(option, position);

        with renamed as (
          select option->>'previousLabel' as old_label, option->>'label' as new_label
          from jsonb_array_elements(option_list) options(option) where option->>'previousLabel' is not null
        ), cell_values as (
          select c.record_id, case when target.type = 'select' then (
            select to_jsonb(r.new_label) from renamed r where r.old_label = c.value#>>'{}'
          ) else (
            select jsonb_agg(r.new_label order by choices.position)
            from jsonb_array_elements_text(c.value) with ordinality choices(label, position)
            join renamed r on r.old_label = choices.label
          ) end as next_value
          from workspace_database_data.cells c
          where c.database_id = p_id and c.field_id = target_id and c.value <> 'null'::jsonb
        ), changed as (
          update workspace_database_data.cells c
          set value = coalesce(v.next_value, 'null'::jsonb), revision = c.revision + 1
          from cell_values v
          where c.database_id = p_id and c.field_id = target_id and c.record_id = v.record_id
            and c.value is distinct from coalesce(v.next_value, 'null'::jsonb)
          returning c.record_id
        )
        update workspace_database_data.records r set revision = r.revision + 1
        from changed where r.database_id = p_id and r.id = changed.record_id;

        update workspace_database_data.fields f set options = column_options, option_colors = column_colors
          where f.database_id = p_id and f.id = target_id;

        -- Keep saved choice filters aligned with edited labels, just like selected cells.
        with renamed as (
          select option->>'previousLabel' as old_label, option->>'label' as new_label
          from jsonb_array_elements(option_list) options(option)
          where option->>'previousLabel' is not null
        ), adjusted_views as (
          select v.id, v.config
            || case when lower(v.config#>>'{filter,fieldId}') = target_id::text
                and v.config#>>'{filter,operator}' = 'equals' then
                jsonb_build_object('filter', case when legacy_choice.values is null then 'null'::jsonb
                  else jsonb_set(v.config->'filter', '{value}', case when target.type = 'select'
                    then legacy_choice.values->0 else legacy_choice.values end) end)
                else '{}'::jsonb end
            || case when jsonb_typeof(v.config->'conditions') = 'array'
                then jsonb_build_object('conditions', coalesce(conditions.value, '[]'::jsonb))
                else '{}'::jsonb end as config
          from workspace_database_data.views v
          cross join lateral (
            select jsonb_agg(coalesce(r.new_label, chosen.label) order by chosen.position) as values
            from jsonb_array_elements_text(case jsonb_typeof(v.config#>'{filter,value}')
              when 'string' then jsonb_build_array(v.config#>'{filter,value}')
              when 'array' then v.config#>'{filter,value}'
              else '[]'::jsonb end) with ordinality chosen(label, position)
            left join renamed r on r.old_label = chosen.label
            where r.new_label is not null or not (chosen.label = any(target.options))
          ) legacy_choice
          cross join lateral (
            select jsonb_agg(case when scoped.matches then jsonb_set(c.condition, '{values}', choices.values)
                else c.condition end order by c.position) as value
            from jsonb_array_elements(case when jsonb_typeof(v.config->'conditions') = 'array'
              then v.config->'conditions' else '[]'::jsonb end) with ordinality c(condition, position)
            cross join lateral (
              select lower(c.condition->>'fieldKey') = target_id::text
                and c.condition->>'operator' in ('all', 'any', 'none') as matches
            ) scoped
            cross join lateral (
              select jsonb_agg(coalesce(r.new_label, chosen.label) order by chosen.position) as values
              from jsonb_array_elements_text(case when scoped.matches and jsonb_typeof(c.condition->'values') = 'array'
                then c.condition->'values' else '[]'::jsonb end) with ordinality chosen(label, position)
              left join renamed r on r.old_label = chosen.label
              where r.new_label is not null or not (chosen.label = any(target.options))
            ) choices
            where scoped.matches is not true or choices.values is not null
          ) conditions
          where v.database_id = p_id and (v.config ? 'conditions' or lower(v.config#>>'{filter,fieldId}') = target_id::text)
        )
        update workspace_database_data.views v set config = edited.config
        from adjusted_views edited where v.database_id = p_id and v.id = edited.id and v.config is distinct from edited.config;
      elsif operation = 'create-select-option' then
        if option_name is null or length(option_name) not between 1 and 100
          or coalesce(color_name, '') not in ('gray','red','orange','amber','green','teal','blue','violet','pink') then
          raise exception 'Enter a valid option and color' using errcode = '22023';
        end if;
        if exists (select 1 from unnest(target.options) as labels(label) where lower(label) = lower(option_name))
          or cardinality(target.options) >= 100 then
          raise exception 'Choose a unique option within the 100-option limit' using errcode = '22023';
        end if;
        select * into source from workspace_database_data.records
          where database_id = p_id and id = (p_operation->>'recordId')::uuid and deleted_at is null;
        if not found then raise exception 'Record is unavailable' using errcode = 'P0002'; end if;
        select * into saved_cell from workspace_database_data.cells c
          where c.database_id = p_id and c.record_id = source.id and c.field_id = target_id;
        current_revision := coalesce(saved_cell.revision, 0);
        if (p_operation->>'expectedRevision')::integer is distinct from current_revision then
          response := workspace_database_data.result(item, 'cell');
        else
          target.options := array_append(target.options, option_name);
          perform workspace_database_data.validate_cell(target, value_to_save);
          if not coalesce(
            case when target.type = 'select' then value_to_save = to_jsonb(option_name)
              else value_to_save ? option_name end, false
          ) then
            raise exception 'Select the new option' using errcode = '22023';
          end if;
          if octet_length(value_to_save::text) + coalesce((
            select sum(octet_length(c.value::text)) from workspace_database_data.cells c
            join workspace_database_data.fields f on f.database_id = c.database_id and f.id = c.field_id
            where c.database_id = p_id and c.record_id = source.id and c.field_id <> target_id and f.deleted_at is null
          ), 0) > 24000 then
            raise exception 'This record contains too much text. Try a shorter value' using errcode = '22023';
          end if;
          update workspace_database_data.fields set options = target.options,
            option_colors = option_colors || jsonb_build_object(option_name, color_name)
            where database_id = p_id and id = target_id;
          insert into workspace_database_data.cells (database_id, record_id, field_id, value, revision)
            values (p_id, source.id, target_id, value_to_save, current_revision + 1)
            on conflict (database_id, record_id, field_id) do update
              set value = excluded.value, revision = excluded.revision returning * into saved_cell;
          update workspace_database_data.records set revision = revision + 1 where database_id = p_id and id = source.id;
        end if;
        cell_result := jsonb_build_object('value', coalesce(saved_cell.value, 'null'::jsonb), 'revision', coalesce(saved_cell.revision, 0));
      elsif operation = 'move-field' then
        if coalesce(direction, '') not in ('left', 'right') then raise exception 'Choose how to move the column' using errcode = '22023'; end if;
        select * into other from workspace_database_data.fields
          where database_id = p_id and deleted_at is null
            and ((direction = 'left' and position < target.position) or (direction = 'right' and position > target.position))
          order by case when direction = 'left' then -position else position end limit 1;
        if found then
          update workspace_database_data.fields set position = case when id = target_id then other.position else target.position end
            where database_id = p_id and id in (target_id, other.id);
        else
          response := workspace_database_data.result(item);
        end if;
      else
        if (target.type, target.entity_type) is distinct from (column_type, column_entity) then
          if target.type = 'number' and exists (
            select 1 from workspace_database_data.fields f where f.database_id = p_id and f.deleted_at is null and f.type = 'formula'
            and ((f.formula#>>'{left,kind}' = 'field' and lower(f.formula#>>'{left,fieldId}') = target_id::text)
              or (f.formula#>>'{right,kind}' = 'field' and lower(f.formula#>>'{right,fieldId}') = target_id::text))
          ) then
            raise exception 'Change the formulas that use this column first' using errcode = '22023';
          end if;
          if target.type = 'formula' and exists (
            select 1 from workspace_database_data.records r where r.database_id = p_id
            and workspace_database_data.calculate_value(p_id, r.id, target.formula) is not null
          ) then
            raise exception 'This column contains calculated values. Use a new column to keep them' using errcode = '22023';
          end if;
          if column_type = 'text' then
            if exists (
              select 1 from workspace_database_data.cells c where c.database_id = p_id and c.field_id = target_id
              and c.value <> 'null'::jsonb and length(workspace_database_data.column_text(c.value, target.type)) > 8000
            ) then
              raise exception 'An existing value is too long for a text column' using errcode = '22023';
            end if;
            with changed as (
              update workspace_database_data.cells c
              set value = to_jsonb(workspace_database_data.column_text(c.value, target.type)), revision = revision + 1
              where c.database_id = p_id and c.field_id = target_id and c.value <> 'null'::jsonb
              returning record_id
            )
            update workspace_database_data.records r set revision = r.revision + 1
              from changed where r.database_id = p_id and r.id = changed.record_id;
          elsif exists (
            select 1 from workspace_database_data.cells c where c.database_id = p_id and c.field_id = target_id and c.value <> 'null'::jsonb
          ) then
            raise exception 'This column contains values. Change to text or use a new column to keep them' using errcode = '22023';
          end if;
          update workspace_database_data.views v set config = v.config
            || case when lower(v.config#>>'{filter,fieldId}') = target_id::text then '{"filter":null}'::jsonb else '{}'::jsonb end
            || case when lower(v.config#>>'{layout,fieldId}') = target_id::text
                then '{"layout":{"type":"table"},"groupBy":null}'::jsonb else '{}'::jsonb end
            || case when jsonb_typeof(v.config->'conditions') = 'array' then jsonb_build_object('conditions', coalesce((
                select jsonb_agg(c.condition order by c.position)
                from jsonb_array_elements(v.config->'conditions') with ordinality c(condition, position)
                where lower(c.condition->>'fieldKey') is distinct from target_id::text
              ), '[]'::jsonb)) else '{}'::jsonb end
            where v.database_id = p_id and (lower(v.config#>>'{filter,fieldId}') = target_id::text
              or lower(v.config#>>'{layout,fieldId}') = target_id::text
              or v.config->'conditions' @> jsonb_build_array(jsonb_build_object('fieldKey', target_id)));
        elsif column_type in ('select', 'multiselect') and exists (
          select 1 from workspace_database_data.cells c where c.database_id = p_id and c.field_id = target_id and c.value <> 'null'::jsonb
            and case when column_type = 'select' then not (c.value#>>'{}' = any(column_options))
              else exists (select 1 from jsonb_array_elements_text(c.value) choices(label) where not (label = any(column_options))) end
        ) then
          raise exception 'Change the records using these options before removing the options' using errcode = '22023';
        end if;
        update workspace_database_data.fields set type = column_type, entity_type = column_entity, options = column_options, formula = column_formula,
          option_colors = coalesce((select jsonb_object_agg(label, color) from jsonb_each(target.option_colors) colors(label, color)
             where label = any(column_options)), '{}'::jsonb)
          where database_id = p_id and id = target_id;
      end if;
    end if;
  end if;

  if response is null then
    update public.workspace_databases
      set revision = revision + 1, schema_revision = schema_revision + case when operation = 'duplicate-record' then 0 else 1 end,
        updated_at = now() where id = p_id returning * into item;
    response := workspace_database_data.result(item);
  end if;
  if cell_result is not null then response := response || jsonb_build_object('cell', cell_result); end if;
  insert into workspace_database_data.receipts values ((select auth.uid()), p_request_id, fingerprint, response);
  return response;
end;
$$;

create or replace function public.workspace_database_change(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language sql set search_path = '' as $$
  select workspace_database_data.change_database(p_id, p_request_id, p_operation);
$$;

alter function workspace_database_data.read_database(uuid,integer,uuid,boolean,text,jsonb,uuid) rename to read_database_before_editor_extensions;
revoke all on function workspace_database_data.read_database_before_editor_extensions(uuid,integer,uuid,boolean,text,jsonb,uuid) from public, anon, authenticated;

create function workspace_database_data.read_database(p_id uuid, p_offset integer, p_view_id uuid, p_trash boolean,
  p_search text, p_config jsonb, p_record_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  view_layout jsonb;
  selected_config jsonb := p_config;
  snapshot jsonb;
  fields jsonb;
  creator jsonb;
begin
  perform admin_operations.assert_actor();
  if p_config->'browse' = 'true'::jsonb then
    selected_config := p_config - 'browse';
    if not selected_config ? 'layout' and p_view_id is not null then
      select config->'layout' into view_layout from workspace_database_data.views where database_id = p_id and id = p_view_id;
      if view_layout is not null then selected_config := selected_config || jsonb_build_object('layout', view_layout); end if;
    end if;
  end if;
  snapshot := workspace_database_data.read_database_before_editor_extensions(p_id,p_offset,p_view_id,p_trash,p_search,selected_config,p_record_id);
  select coalesce(jsonb_agg(payload || jsonb_strip_nulls(jsonb_build_object(
    'entityType', f.entity_type,
    'optionColors', case when f.type in ('select','multiselect') then f.option_colors end,
    'hasValues', f.type = 'formula' or exists (
      select 1 from workspace_database_data.cells c
      where c.database_id = p_id and c.field_id = f.id and c.value <> 'null'::jsonb
    ),
    'usedByFormula', f.type = 'number' and exists (
      select 1 from workspace_database_data.fields calculation where calculation.database_id = p_id
        and calculation.type = 'formula' and calculation.deleted_at is null
        and ((calculation.formula#>>'{left,kind}' = 'field' and lower(calculation.formula#>>'{left,fieldId}') = f.id::text)
          or (calculation.formula#>>'{right,kind}' = 'field' and lower(calculation.formula#>>'{right,fieldId}') = f.id::text))
    )
  )) order by entries.position), '[]'::jsonb)
    into fields from jsonb_array_elements(snapshot->'fields') with ordinality as entries(payload, position)
    join workspace_database_data.fields f on f.database_id = p_id and f.id = (payload->>'id')::uuid;
  select jsonb_build_object('id', s.id, 'label', coalesce(nullif(btrim(concat_ws(' ', s.first_name,s.last_name)), ''), 'Staff'))
    into creator from public.workspace_databases d join public.staff s on s.id = d.created_by where d.id = p_id;
  return jsonb_set(jsonb_set(snapshot, '{fields}', fields), '{database,createdBy}', coalesce(creator, 'null'::jsonb));
end;
$$;

create or replace function public.workspace_database_read(
  p_id uuid, p_offset integer default 0, p_view_id uuid default null, p_trash boolean default false,
  p_search text default null, p_config jsonb default null, p_record_id uuid default null
) returns jsonb language sql stable set search_path = '' as $$
  select workspace_database_data.read_database(p_id, p_offset, p_view_id, p_trash, p_search, p_config, p_record_id);
$$;

revoke all on function workspace_database_data.validate_reference(text,jsonb),
  workspace_database_data.validate_cell(workspace_database_data.fields,jsonb),
  workspace_database_data.validate_cell_before_entity_columns(workspace_database_data.fields,jsonb),
  workspace_database_data.column_text(jsonb,text), workspace_database_data.change_database(uuid,uuid,jsonb),
  workspace_database_data.read_database(uuid,integer,uuid,boolean,text,jsonb,uuid) from public, anon, authenticated;
grant execute on function workspace_database_data.change_database(uuid,uuid,jsonb),
  workspace_database_data.read_database(uuid,integer,uuid,boolean,text,jsonb,uuid) to authenticated;

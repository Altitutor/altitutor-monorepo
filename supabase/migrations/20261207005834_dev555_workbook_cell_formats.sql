-- Apply formatting in the same versioned cell batch as authored inputs.
create function workspace_workbook_private.valid_cell_format(p_format jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_format) is distinct from 'object' then false
    else not exists (
      select 1 from jsonb_each(p_format) as field(key, value)
      where not case field.key
        when 'kind' then jsonb_typeof(field.value) = 'string' and field.value #>> '{}' in (
          'number', 'currency', 'accounting', 'percent', 'scientific', 'date', 'date-time', 'time', 'duration', 'text'
        )
        when 'fill' then jsonb_typeof(field.value) = 'string' and field.value #>> '{}' ~ '^#[0-9A-F]{6}$'
        when 'color' then jsonb_typeof(field.value) = 'string' and field.value #>> '{}' ~ '^#[0-9A-F]{6}$'
        when 'align' then jsonb_typeof(field.value) = 'string' and field.value #>> '{}' in ('left','center','right')
        when 'bold' then field.value = 'true'::jsonb
        when 'italic' then field.value = 'true'::jsonb
        when 'underline' then field.value = 'true'::jsonb
        when 'strike' then field.value = 'true'::jsonb
        else false
      end
    )
  end;
$$;
revoke all on function workspace_workbook_private.valid_cell_format(jsonb) from public, anon, authenticated;

alter table workspace_workbook_private.cells
  add column format jsonb not null default '{}'::jsonb,
  add constraint workbook_cell_format_valid check (workspace_workbook_private.valid_cell_format(format));

create or replace function workspace_workbook_private.save_cells(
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

  if added_coordinates > 0 and added_coordinates + (
    select count(*) from workspace_workbook_private.cells c
    join workspace_workbook_private.sheets s on s.id = c.sheet_id where s.workbook_id = p_workbook_id
  ) > 5000 then
    raise exception 'This workbook has reached its 5,000 cell changes limit' using errcode = '23514';
  end if;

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

create or replace function workspace_workbook_private.saved_cell_state(p_changes jsonb, p_version bigint)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object(
    'row', edit."row", 'column', edit."column", 'input', edit.input, 'version', p_version
  ) || case when coalesce(edit.format, '{}'::jsonb) = '{}'::jsonb then '{}'::jsonb
      else jsonb_build_object('format', edit.format) end
    order by edit."row", edit."column")
  from jsonb_to_recordset(p_changes) as edit("row" integer, "column" integer, input text, format jsonb);
$$;

create or replace function workspace_workbook_private.read_workbook(p_id uuid)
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
        'rowCount', s.row_count, 'columnCount', s.column_count, 'gridRevision', s.grid_revision,
        'cells', coalesce((
          select jsonb_agg(jsonb_build_object(
            'row', c.row_number, 'column', c.column_number, 'input', c.input, 'version', c.version
          ) || case when c.format = '{}'::jsonb then '{}'::jsonb else jsonb_build_object('format', c.format) end
          order by c.row_number, c.column_number)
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

create or replace function workspace_workbook_private.insert_axis(
  p_workbook_id uuid, p_sheet workspace_workbook_private.sheets, p_change jsonb, p_revision bigint
) returns void language plpgsql set search_path = '' as $$
declare
  axis text := p_change->>'axis';
  insert_at integer;
  insert_count integer;
  formulas jsonb := p_change->'formulas';
  moved workspace_workbook_private.cells[];
begin
  if axis is null or axis not in ('row','column')
    or jsonb_typeof(p_change->'at') is distinct from 'number'
    or jsonb_typeof(p_change->'count') is distinct from 'number'
    or jsonb_typeof(formulas) is distinct from 'array'
  then
    raise exception 'Specify a valid row or column insertion' using errcode = '22023';
  end if;
  insert_at := (p_change->>'at')::integer;
  insert_count := (p_change->>'count')::integer;
  if insert_count not between 1 and 100 or insert_at < 1
    or (axis = 'row' and insert_at > p_sheet.row_count + 1)
    or (axis = 'column' and insert_at > p_sheet.column_count + 1)
  then
    raise exception 'Specify a valid row or column insertion' using errcode = '22023';
  end if;
  if (axis = 'row' and p_sheet.row_count + insert_count > 1000)
    or (axis = 'column' and p_sheet.column_count + insert_count > 100)
  then
    raise exception 'This sheet has reached its row or column limit' using errcode = '23514';
  end if;

  if jsonb_array_length(formulas) > 5000 or exists (
    select 1 from jsonb_array_elements(formulas) formula
    where jsonb_typeof(formula) is distinct from 'object'
      or jsonb_typeof(formula->'sheetId') is distinct from 'string'
      or jsonb_typeof(formula->'row') is distinct from 'number'
      or jsonb_typeof(formula->'column') is distinct from 'number'
      or jsonb_typeof(formula->'input') is distinct from 'string'
      or left(formula->>'input', 1) <> '='
      or octet_length(formula->>'input') not between 1 and 2048
  ) then
    raise exception 'Specify the workbook formulas after insertion' using errcode = '22023';
  end if;
  -- Only existing formula coordinates may be rewritten. Duplicate coordinates and changes to
  -- other inputs fail before writes. Concurrent edits to any sheet fail the caller's revision check.
  if exists (
    select 1 from jsonb_to_recordset(formulas) f("sheetId" uuid, "row" integer, "column" integer, input text)
    left join workspace_workbook_private.sheets s on s.id = f."sheetId" and s.workbook_id = p_workbook_id
    left join workspace_workbook_private.cells c on c.sheet_id = s.id
      and c.row_number = f."row" and c.column_number = f."column" and left(c.input, 1) = '='
    group by f."sheetId", f."row", f."column", c.sheet_id
    having c.sheet_id is null or count(*) > 1
  ) then
    raise exception 'Workbook formula coordinates did not match' using errcode = '22023';
  end if;

  update workspace_workbook_private.cells c set input = f.input, version = p_revision
  from jsonb_to_recordset(formulas) f("sheetId" uuid, "row" integer, "column" integer, input text)
  where c.sheet_id = f."sheetId" and c.row_number = f."row" and c.column_number = f."column"
    and c.input is distinct from f.input;

  -- Move overlapping coordinates only after deleting the old slots, so immediate uniqueness
  -- enforcement remains compatible with the cell-writing upsert.
  with removed as (
    delete from workspace_workbook_private.cells c where c.sheet_id = p_sheet.id
      and case when axis = 'row' then c.row_number >= insert_at else c.column_number >= insert_at end
    returning c as cell
  ) select array_agg(removed.cell) into moved from removed;
  insert into workspace_workbook_private.cells (sheet_id, row_number, column_number, input, version, format)
  select c.sheet_id, c.row_number + case when axis = 'row' then insert_count else 0 end,
    c.column_number + case when axis = 'column' then insert_count else 0 end, c.input, p_revision, c.format
  from unnest(moved) c;

  update workspace_workbook_private.sheets s set
    row_count = s.row_count + case when s.id = p_sheet.id and axis = 'row' then insert_count else 0 end,
    column_count = s.column_count + case when s.id = p_sheet.id and axis = 'column' then insert_count else 0 end,
    grid_revision = s.grid_revision + 1
  where s.workbook_id = p_workbook_id;
end;
$$;

create or replace function workspace_workbook_private.delete_structure(p_id uuid, p_request_id uuid, p_change jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  workbook public.workspace_workbooks%rowtype;
  sheet workspace_workbook_private.sheets%rowtype;
  receipt workspace_workbook_private.receipts%rowtype;
  request_hash bytea;
  target_id uuid;
  axis text;
  first_index integer;
  last_index integer;
  removed_count integer;
  extent integer;
  formulas jsonb := p_change->'formulas';
  moved workspace_workbook_private.cells[];
  response jsonb;
begin
  perform workspace_workbook_private.require_admin();
  if p_id is null or p_request_id is null or pg_column_size(p_change) > 2400000
    or jsonb_typeof(p_change->'sheetId') is distinct from 'string'
    or jsonb_typeof(p_change->'expectedStructureRevision') is distinct from 'number'
    or jsonb_typeof(p_change->'expectedWorkbookRevision') is distinct from 'number'
    or jsonb_typeof(formulas) is distinct from 'array'
  then raise exception 'Specify a valid sheet, row or column deletion' using errcode = '22023'; end if;

  target_id := (p_change->>'sheetId')::uuid;
  request_hash := extensions.digest(p_change::text, 'sha256');
  select w.* into workbook from public.workspace_workbooks w where w.id = p_id for no key update;
  if not found then raise exception 'Workbook not found' using errcode = 'P0002'; end if;
  select r.* into receipt from workspace_workbook_private.receipts r
    where r.workbook_id = p_id and r.actor_id = actor and r.request_id = p_request_id;
  if found then
    if receipt.fingerprint <> request_hash then
      raise exception 'Workbook request key reused' using errcode = '22023';
    end if;
    return receipt.result;
  end if;

  if workbook.deleted_at is not null then
    raise exception 'Restore this workbook before editing' using errcode = '23514';
  end if;
  if (p_change->>'expectedStructureRevision')::bigint is distinct from workbook.structure_revision
    or (p_change->>'expectedWorkbookRevision')::bigint is distinct from workbook.revision
  then
    return jsonb_build_object('status','conflict','reason','structure',
      'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
  end if;

  select s.* into sheet from workspace_workbook_private.sheets s where s.id = target_id and s.workbook_id = p_id;
  if not found then
    return jsonb_build_object('status','conflict','reason','sheet',
      'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
  end if;
  if p_change->>'type' = 'delete-axis' then
    axis := p_change->>'axis';
    if axis is null or axis not in ('row','column')
      or jsonb_typeof(p_change->'at') is distinct from 'number'
      or jsonb_typeof(p_change->'count') is distinct from 'number'
    then raise exception 'Specify a valid row or column deletion' using errcode = '22023'; end if;
    extent := case when axis = 'row' then sheet.row_count else sheet.column_count end;
    first_index := (p_change->>'at')::integer;
    removed_count := (p_change->>'count')::integer;
    last_index := first_index + removed_count - 1;
    if first_index < 1 or removed_count < 1 or last_index > extent then
      raise exception 'Specify a valid row or column deletion' using errcode = '22023';
    end if;
    if removed_count >= extent then
      raise exception 'Keep at least one row and one column in the sheet' using errcode = '23514';
    end if;
  elsif (select count(*) from workspace_workbook_private.sheets s where s.workbook_id = p_id) <= 1 then
    raise exception 'Keep at least one sheet in the workbook' using errcode = '23514';
  end if;

  if jsonb_array_length(formulas) > 5000 or exists (
    select 1 from jsonb_array_elements(formulas) formula
    where jsonb_typeof(formula) is distinct from 'object'
      or jsonb_typeof(formula->'sheetId') is distinct from 'string'
      or jsonb_typeof(formula->'row') is distinct from 'number'
      or jsonb_typeof(formula->'column') is distinct from 'number'
      or jsonb_typeof(formula->'input') is distinct from 'string'
      or left(formula->>'input', 1) <> '=' or octet_length(formula->>'input') not between 1 and 2048
  ) or exists (
    select 1 from jsonb_to_recordset(formulas) f("sheetId" uuid, "row" integer, "column" integer, input text)
    left join workspace_workbook_private.sheets s on s.id = f."sheetId" and s.workbook_id = p_id
      and not (s.id = target_id and (axis is null
        or (case when axis = 'row' then f."row" else f."column" end) between first_index and last_index))
    left join workspace_workbook_private.cells c on c.sheet_id = s.id
      and c.row_number = f."row" and c.column_number = f."column" and left(c.input, 1) = '='
    group by f."sheetId", f."row", f."column", c.sheet_id
    having c.sheet_id is null or count(*) > 1
  ) then raise exception 'Workbook formula coordinates did not match' using errcode = '22023'; end if;

  update workspace_workbook_private.cells c set input = f.input, version = workbook.revision + 1
  from jsonb_to_recordset(formulas) f("sheetId" uuid, "row" integer, "column" integer, input text)
  where c.sheet_id = f."sheetId" and c.row_number = f."row" and c.column_number = f."column"
    and c.input is distinct from f.input;

  if axis is null then
    delete from workspace_workbook_private.sheets s where s.id = target_id;
  else
    with removed as (
      delete from workspace_workbook_private.cells c where c.sheet_id = target_id
        and (case when axis = 'row' then c.row_number else c.column_number end) >= first_index
      returning c as cell
    ) select array_agg(removed.cell) into moved from removed;
    insert into workspace_workbook_private.cells (sheet_id, row_number, column_number, input, version, format)
    select c.sheet_id, c.row_number - case when axis = 'row' then removed_count else 0 end,
      c.column_number - case when axis = 'column' then removed_count else 0 end, c.input, workbook.revision + 1, c.format
    from unnest(moved) c
    where (case when axis = 'row' then c.row_number else c.column_number end) > last_index;
    update workspace_workbook_private.sheets s set
      row_count = s.row_count - case when axis = 'row' then removed_count else 0 end,
      column_count = s.column_count - case when axis = 'column' then removed_count else 0 end
    where s.id = target_id;
  end if;

  -- A pending draft can refer to deleted cells or sheets, wherever it is edited.
  update workspace_workbook_private.sheets s set grid_revision = s.grid_revision + 1
    where s.workbook_id = p_id;
  update public.workspace_workbooks w set revision = w.revision + 1,
    structure_revision = w.structure_revision + 1, updated_at = now() where w.id = p_id;
  response := jsonb_build_object('status','saved','revision',workbook.revision + 1,
    'structureRevision',workbook.structure_revision + 1,'cells','[]'::jsonb);
  insert into workspace_workbook_private.receipts (workbook_id, actor_id, request_id, fingerprint, result)
    values (p_id, actor, p_request_id, request_hash, response);
  return response;
end;
$$;

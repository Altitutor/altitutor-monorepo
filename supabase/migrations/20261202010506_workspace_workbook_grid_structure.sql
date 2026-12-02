-- Sheet dimensions and a coordinate revision belong to each sheet, independently of edits to its values.
alter table workspace_workbook_private.sheets
  add column row_count integer not null default 100 check (row_count between 1 and 1000),
  add column column_count integer not null default 26 check (column_count between 1 and 100),
  add column grid_revision bigint not null default 1 check (grid_revision > 0);

-- Earlier snapshots used the global limits for every sheet. Keep the extents of any saved coordinates.
update workspace_workbook_private.sheets s set row_count = greatest(s.row_count, extents.last_row),
  column_count = greatest(s.column_count, extents.last_column)
from (
  select c.sheet_id, max(c.row_number) last_row, max(c.column_number) last_column
  from workspace_workbook_private.cells c group by c.sheet_id
) extents where extents.sheet_id = s.id;

-- The caller holds the workbook lock and supplies a complete set of formula values transformed
-- from the specified workbook revision. Positions here are the positions before the insertion.
create function workspace_workbook_private.insert_axis(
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
  -- Compare both sets. Duplicate coordinates, missing formulas, and changes to non-formula
  -- values fail before any writes. Independent edits made since calculation also fail at the caller.
  if jsonb_array_length(formulas) is distinct from (
    select count(*) from workspace_workbook_private.cells c
    join workspace_workbook_private.sheets s on s.id = c.sheet_id
    where s.workbook_id = p_workbook_id and left(c.input, 1) = '='
  ) or exists (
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
  insert into workspace_workbook_private.cells (sheet_id, row_number, column_number, input, version)
  select c.sheet_id, c.row_number + case when axis = 'row' then insert_count else 0 end,
    c.column_number + case when axis = 'column' then insert_count else 0 end, c.input, p_revision
  from unnest(moved) c;

  update workspace_workbook_private.sheets s set
    row_count = s.row_count + case when axis = 'row' then insert_count else 0 end,
    column_count = s.column_count + case when axis = 'column' then insert_count else 0 end,
    grid_revision = s.grid_revision + 1
  where s.id = p_sheet.id;
end;
$$;
revoke all on function workspace_workbook_private.insert_axis(uuid,workspace_workbook_private.sheets,jsonb,bigint)
  from public, anon, authenticated;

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

create or replace function workspace_workbook_private.patch_workbook(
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
  sheet workspace_workbook_private.sheets%rowtype;
  response jsonb;
  conflict_cells jsonb;
  next_revision bigint;
  next_structure_revision bigint;
begin
  perform workspace_workbook_private.require_admin();
  if p_id is null or p_request_id is null
    or jsonb_typeof(p_change) is distinct from 'object'
    or pg_column_size(p_change) > (case when change_type = 'insert-axis' then 2400000 else 600000 end)
    or change_type is null or change_type not in (
      'edit-cells','insert-axis','add-sheet','rename-sheet','delete-sheet','rename','move','trash','restore'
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
  if change_type in ('edit-cells','insert-axis','rename-sheet','delete-sheet') then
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

  if sheet_id is not null then
    select s.* into sheet from workspace_workbook_private.sheets s where s.workbook_id = p_id and s.id = sheet_id;
    if not found then
      return jsonb_build_object('status','conflict','reason','sheet',
        'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
    end if;
  end if;
  if change_type = 'insert-axis' then
    if jsonb_typeof(p_change->'expectedWorkbookRevision') is distinct from 'number' then
      raise exception 'Specify an expected workbook version' using errcode = '22023';
    end if;
    if (p_change->>'expectedWorkbookRevision')::bigint is distinct from workbook.revision then
      return jsonb_build_object('status','conflict','reason','structure',
        'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
    end if;
  elsif change_type = 'edit-cells' then
    -- Old clients may edit unchanged grids only. After an insertion they must refresh and send a grid revision.
    if (p_change ? 'expectedGridRevision' and jsonb_typeof(p_change->'expectedGridRevision') is distinct from 'number') then
      raise exception 'Specify a valid grid version' using errcode = '22023';
    end if;
    if coalesce((p_change->>'expectedGridRevision')::bigint, 1) <> sheet.grid_revision then
      return jsonb_build_object('status','conflict','reason','structure',
        'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
    end if;
    if jsonb_typeof(p_change->'changes') = 'array' and exists (
      select 1 from jsonb_to_recordset(p_change->'changes') edit("row" integer, "column" integer)
      where edit."row" > sheet.row_count or edit."column" > sheet.column_count
    ) then
      raise exception 'Add rows or columns before writing beyond this sheet' using errcode = '22023';
    end if;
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
    when 'insert-axis' then
      perform workspace_workbook_private.insert_axis(p_id, sheet, p_change, next_revision);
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

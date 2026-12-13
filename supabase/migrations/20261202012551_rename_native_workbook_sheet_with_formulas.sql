-- A rename and the direct formula references it changes share one workbook
-- revision, one transaction, and the same request receipts as other changes.
create function workspace_workbook_private.rename_sheet_with_formulas(
  p_id uuid, p_request_id uuid, p_change jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  workbook public.workspace_workbooks%rowtype;
  prior_receipt workspace_workbook_private.receipts%rowtype;
  request_hash bytea;
  formulas jsonb := p_change->'formulas';
  sheet_id uuid;
  response jsonb;
begin
  perform workspace_workbook_private.require_admin();
  if p_id is null or p_request_id is null
    or jsonb_typeof(p_change) is distinct from 'object' or pg_column_size(p_change) > 2400000
    or p_change->>'type' is distinct from 'rename-sheet'
    or jsonb_typeof(p_change->'sheetId') is distinct from 'string'
    or jsonb_typeof(p_change->'name') is distinct from 'string'
    or jsonb_typeof(p_change->'expectedWorkbookRevision') is distinct from 'number'
    or jsonb_typeof(p_change->'expectedStructureRevision') is distinct from 'number'
    or jsonb_typeof(formulas) is distinct from 'array'
  then
    raise exception 'Specify a valid sheet rename' using errcode = '22023';
  end if;
  sheet_id := (p_change->>'sheetId')::uuid;
  request_hash := extensions.digest(p_change::text, 'sha256');

  select w.* into workbook from public.workspace_workbooks w where w.id = p_id for no key update;
  if not found then raise exception 'Workbook not found' using errcode = 'P0002'; end if;
  select r.* into prior_receipt from workspace_workbook_private.receipts r
    where r.workbook_id = p_id and r.actor_id = actor and r.request_id = p_request_id;
  if found then
    if prior_receipt.fingerprint <> request_hash then
      raise exception 'Workbook request key reused' using errcode = '22023';
    end if;
    return prior_receipt.result;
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
  if not exists (select 1 from workspace_workbook_private.sheets s where s.workbook_id = p_id and s.id = sheet_id) then
    return jsonb_build_object('status','conflict','reason','sheet',
      'revision',workbook.revision,'structureRevision',workbook.structure_revision,'cells','[]'::jsonb);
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
  ) or exists (
    select 1 from jsonb_to_recordset(formulas) f("sheetId" uuid, "row" integer, "column" integer, input text)
    left join workspace_workbook_private.sheets s on s.id = f."sheetId" and s.workbook_id = p_id
    left join workspace_workbook_private.cells c on c.sheet_id = s.id
      and c.row_number = f."row" and c.column_number = f."column" and left(c.input, 1) = '='
    group by f."sheetId", f."row", f."column", c.sheet_id
    having c.sheet_id is null or count(*) > 1
  ) then
    raise exception 'Workbook formula coordinates did not match' using errcode = '22023';
  end if;

  -- Unsubmitted formulas on any sheet can still refer to the old name.
  update workspace_workbook_private.sheets s set
    name = case when s.id = sheet_id then p_change->>'name' else s.name end,
    grid_revision = s.grid_revision + 1
  where s.workbook_id = p_id;
  update workspace_workbook_private.cells c set input = f.input, version = workbook.revision + 1
  from jsonb_to_recordset(formulas) f("sheetId" uuid, "row" integer, "column" integer, input text)
  where c.sheet_id = f."sheetId" and c.row_number = f."row" and c.column_number = f."column"
    and c.input is distinct from f.input;
  update public.workspace_workbooks w set revision = w.revision + 1,
    structure_revision = w.structure_revision + 1, updated_at = now() where w.id = p_id;

  response := jsonb_build_object('status','saved','revision',workbook.revision + 1,
    'structureRevision',workbook.structure_revision + 1,'cells','[]'::jsonb);
  insert into workspace_workbook_private.receipts (workbook_id, actor_id, request_id, fingerprint, result)
    values (p_id, actor, p_request_id, request_hash, response);
  return response;
end;
$$;
revoke all on function workspace_workbook_private.rename_sheet_with_formulas(uuid,uuid,jsonb)
  from public, anon, authenticated;
grant execute on function workspace_workbook_private.rename_sheet_with_formulas(uuid,uuid,jsonb) to authenticated;

-- Preserve existing RPC clients and historical receipts. A legacy rename still
-- cannot rename a sheet while formulas exist.
create or replace function public.patch_workspace_workbook(p_id uuid, p_request_id uuid, p_change jsonb)
returns jsonb language sql set search_path = '' as $$
  select case when p_change->>'type' = 'rename-sheet' and p_change ? 'expectedWorkbookRevision'
    then workspace_workbook_private.rename_sheet_with_formulas(p_id, p_request_id, p_change)
    else workspace_workbook_private.patch_workbook(p_id, p_request_id, p_change)
  end;
$$;

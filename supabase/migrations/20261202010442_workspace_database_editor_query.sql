-- Search, temporary filters and direct record reads use the authenticated snapshot boundary.
drop function public.workspace_database_read(uuid,integer,uuid,boolean);
drop function workspace_database_data.read_database(uuid,integer,uuid,boolean);

create function workspace_database_data.read_database(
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
    if jsonb_typeof(p_config) <> 'object' or not (p_config ?& array['sort','filter']) then
      raise exception 'Invalid table view' using errcode = '22023';
    end if;
    view_config := p_config;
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
      and (p_record_id is null or r.id = p_record_id)
      and (
        p_record_id is not null or nullif(btrim(p_search), '') is null
        or exists (
          select 1 from workspace_database_data.cells search_cell
          join workspace_database_data.fields search_field
            on search_field.database_id = search_cell.database_id and search_field.id = search_cell.field_id
          where search_cell.database_id = p_id and search_cell.record_id = r.id
            and search_field.deleted_at is null and search_field.type <> 'file'
            and strpos(lower(case
              when search_cell.value = 'true'::jsonb then 'yes true'
              when search_cell.value = 'false'::jsonb then 'no false'
              else search_cell.value#>>'{}'
            end), lower(btrim(p_search))) > 0
        )
      )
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

create function public.workspace_database_read(
  p_id uuid, p_offset integer default 0, p_view_id uuid default null, p_trash boolean default false,
  p_search text default null, p_config jsonb default null, p_record_id uuid default null
)
returns jsonb language sql stable set search_path = '' as $$
  select workspace_database_data.read_database(p_id, p_offset, p_view_id, p_trash, p_search, p_config, p_record_id);
$$;

revoke all on function workspace_database_data.read_database(uuid,integer,uuid,boolean,text,jsonb,uuid),
  public.workspace_database_read(uuid,integer,uuid,boolean,text,jsonb,uuid) from public, anon, authenticated;
grant execute on function workspace_database_data.read_database(uuid,integer,uuid,boolean,text,jsonb,uuid),
  public.workspace_database_read(uuid,integer,uuid,boolean,text,jsonb,uuid) to authenticated;

-- New native databases open with a visible text column. Existing databases retain their columns.
create or replace function workspace_database_data.create_database(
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
  insert into workspace_database_data.fields (database_id, id, name, type, position)
    values (p_id, gen_random_uuid(), 'Name', 'text', 1);
  response := workspace_database_data.result(item);
  insert into workspace_database_data.receipts values ((select auth.uid()), p_request_id, fingerprint, response);
  return response;
end;
$$;

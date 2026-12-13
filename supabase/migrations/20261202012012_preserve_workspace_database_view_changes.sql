-- A saved view has independent name and configuration edits. Updates may only target an existing view.
alter function workspace_database_data.change_database(uuid,uuid,jsonb) rename to change_database_before_view_guards;
revoke all on function workspace_database_data.change_database_before_view_guards(uuid,uuid,jsonb) from public, anon, authenticated;

create function workspace_database_data.change_database(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  operation text := p_operation->>'type';
  target_id uuid;
  target_name text;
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
      perform workspace_database_data.validate_view(p_id, p_operation->'config');
    end if;

    case operation
      when 'save-view' then
        if (select count(*) from workspace_database_data.views where database_id = p_id) >= 100 then
          raise exception 'A database can have at most 100 table views' using errcode = '23514';
        end if;
        insert into workspace_database_data.views (database_id, id, name, config)
          values (p_id, target_id, target_name, p_operation->'config');
      when 'rename-view' then
        update workspace_database_data.views set name = target_name
          where database_id = p_id and id = target_id;
        if not found then raise exception 'Table view is unavailable' using errcode = 'P0002'; end if;
      when 'update-view' then
        update workspace_database_data.views set config = p_operation->'config'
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

-- Point the existing API at the new checked implementation. The delegate is only callable by its owner.
create or replace function public.workspace_database_change(p_id uuid, p_request_id uuid, p_operation jsonb)
returns jsonb language sql set search_path = '' as $$
  select workspace_database_data.change_database(p_id, p_request_id, p_operation);
$$;

revoke all on function workspace_database_data.change_database(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function workspace_database_data.change_database(uuid,uuid,jsonb) to authenticated;

alter table public.admin_agent_write_proposals
  add column domain_review jsonb,
  add column domain_result jsonb,
  add column skill_revision_ids uuid[] not null default '{}',
  add column skill_citations jsonb not null default '[]',
  add column decided_by_staff_id uuid references public.staff(id) on delete set null;

-- Pre-cutover pending proposals have no reliable procedure provenance.
-- Preserve their receipts and require a fresh review through the current flow.
update public.admin_agent_write_proposals
set state = 'expired', decided_at = now()
where state = 'pending';

-- Use the same live publication and document checks as the Files read policy.
-- Lock the document before its publication row, as publish/revoke does.
create function private.require_current_admin_agent_skills(p_ids uuid[])
returns void language plpgsql set search_path = '' as $$
declare
  revision_id uuid;
begin
  if cardinality(p_ids) > 8 then
    raise exception 'Too many published skills for one proposal' using errcode = '22023';
  end if;
  for revision_id in select distinct unnest(p_ids) order by 1 loop
    perform 1 from public.notes_documents d
    join public.workspace_skill_revisions skill on skill.document_id = d.id
    where skill.id = revision_id and d.deleted_at is null
    for share of d;
    if not found then
      raise exception 'A published skill is no longer available. Request a fresh proposal.' using errcode = 'PT422';
    end if;
    perform 1 from public.workspace_skill_revisions where id = revision_id and revoked_at is null for share;
    if not found then
      raise exception 'A published skill changed or was revoked. Request a fresh proposal.' using errcode = 'PT422';
    end if;
  end loop;
end;
$$;
revoke all on function private.require_current_admin_agent_skills(uuid[]) from public, anon, authenticated, service_role;

create function private.admin_agent_files_review(p_tool text, p_target uuid, p_properties jsonb, p_lock boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  requested_folder uuid := (p_properties->>'folderId')::uuid;
  folder_row public.notes_folders;
  current_folder uuid;
  folder_path text[] := '{}';
  folder_chain uuid[] := '{}';
  requested_title text;
  operation jsonb := p_properties->'operation';
  operation_type text := operation->>'type';
  db_item public.workspace_databases;
  field workspace_database_data.fields;
  database_record workspace_database_data.records;
  cell workspace_database_data.cells;
  workbook public.workspace_workbooks;
  sheet workspace_workbook_private.sheets;
  edits jsonb;
  added_coordinates bigint;
begin
  case p_tool
    when 'create_admin_database', 'create_admin_workbook' then
      if not p_properties ? 'folderId' then
        raise exception 'Choose a Files folder or the Files root.' using errcode = 'PT422';
      end if;
      requested_title := btrim(case when p_tool = 'create_admin_database' then p_properties->>'name' else p_properties->>'title' end);
      if requested_title is null or length(requested_title) not between 1 and (case when p_tool = 'create_admin_database' then 160 else 255 end)
        or (p_tool = 'create_admin_workbook' and (requested_title ~ '[[:cntrl:]/]' or strpos(requested_title, chr(92)) <> 0)) then
        raise exception 'Enter a valid Files name.' using errcode = 'PT422';
      end if;
      if requested_folder is not null then
        -- Native creation serializes against the folder before inserting the item.
        perform 1 from public.notes_folders where id=requested_folder and deleted_at is null for no key update;
        if not found then raise exception 'The Files folder is unavailable.' using errcode = 'PT422'; end if;
        current_folder := requested_folder;
        while current_folder is not null loop
          select * into folder_row from public.notes_folders where id=current_folder and deleted_at is null for share nowait;
          if not found or current_folder=any(folder_chain) then
            raise exception 'The Files folder ancestry is unavailable.' using errcode='PT422';
          end if;
          folder_chain := array_prepend(folder_row.id,folder_chain);
          folder_path := array_prepend(folder_row.name,folder_path);
          current_folder := folder_row.parent_id;
        end loop;
      end if;
      if p_lock then
        if p_tool = 'create_admin_database' then
          lock table public.workspace_databases in share row exclusive mode;
        else
          lock table public.workspace_workbooks in share row exclusive mode;
        end if;
      end if;
      if (p_tool = 'create_admin_database' and exists (
          select 1 from public.workspace_databases d where lower(d.name) = lower(requested_title) and d.folder_id is not distinct from requested_folder
        )) or (p_tool = 'create_admin_workbook' and exists (
          select 1 from public.workspace_workbooks w where lower(w.title) = lower(requested_title) and w.folder_id is not distinct from requested_folder
        )) then
        raise exception 'An item with this name already exists in the folder. Review it in Files, including Trash.' using errcode = 'PT422';
      end if;
      return jsonb_build_object('title',requested_title,'folder',array_to_string(array_prepend('Files',folder_path),' / '),
        'folderId',requested_folder,'folderAncestors',folder_chain);
    when 'change_admin_database' then
      select * into db_item from public.workspace_databases where id = p_target and deleted_at is null for no key update;
      if not found then raise exception 'The Database is unavailable. Review it in Files.' using errcode = 'PT422'; end if;
      case operation_type
        when 'add-field', 'insert-field' then
          if (operation->>'expectedSchemaRevision')::integer is distinct from db_item.schema_revision then
            raise exception 'The Database fields changed. Review the current fields.' using errcode = 'PT422';
          end if;
          if operation_type = 'insert-field' and (
            operation#>>'{column,fieldType}' is null or operation#>>'{column,fieldType}' = 'formula' or operation#>'{column,formula}' is not null
          ) then
            raise exception 'Use Files for formula field changes.' using errcode = 'PT422';
          end if;
          begin
            if operation_type = 'insert-field' then
              perform workspace_database_data.validate_column_settings(p_target, operation->'column');
            else
              if coalesce(operation->>'fieldType', '') not in ('text','number','checkbox','date','select','url','file') then
                raise exception 'Choose a supported field type' using errcode = '22023';
              end if;
              if operation->>'fieldType' = 'select' and operation->'options' = '[]'::jsonb then
                raise exception 'Choose unique options for a select field' using errcode = '22023';
              end if;
              perform workspace_database_data.validate_column_settings(p_target,
                jsonb_build_object('fieldType',operation->'fieldType','options',operation->'options'));
            end if;
            perform workspace_database_data.review_insert_field_position(p_target, operation);
          exception when invalid_parameter_value or no_data_found or check_violation then
            raise exception using message=sqlerrm, errcode='PT422';
          end;
          if exists (
            select 1 from workspace_database_data.fields f where f.database_id = p_target
              and f.deleted_at is null and lower(f.name) = lower(btrim(operation->>'name'))
          ) then
            raise exception 'A field with this name already exists.' using errcode = 'PT422';
          end if;
        when 'add-record' then
          null;
        when 'set-cell' then
          select * into database_record from workspace_database_data.records r
          where r.database_id = p_target and r.id = (operation->>'recordId')::uuid and r.deleted_at is null;
          if not found then raise exception 'The Database record is unavailable.' using errcode = 'PT422'; end if;
          select * into field from workspace_database_data.fields f
          where f.database_id = p_target and f.id = (operation->>'fieldId')::uuid and f.deleted_at is null;
          if not found or field.type = 'formula' then
            raise exception 'The Database field is unavailable for a typed edit.' using errcode = 'PT422';
          end if;
          perform workspace_database_data.validate_cell(field, operation->'value');
          select * into cell from workspace_database_data.cells c
          where c.database_id = p_target and c.record_id = database_record.id and c.field_id = field.id;
          if coalesce(cell.revision, 0) is distinct from (operation->>'expectedRevision')::integer then
            raise exception 'The Database cell changed. Review its current value.' using errcode = 'PT422';
          end if;
          if operation->'value' is distinct from coalesce(cell.value,'null'::jsonb) then
            begin
              perform workspace_database_data.assert_record_capacity(p_target,database_record.id,field.id,operation->'value');
            exception when invalid_parameter_value then
              raise exception using message=sqlerrm, errcode='PT422';
            end;
          end if;
        else
          raise exception 'Use Files for this Database operation.' using errcode = 'PT422';
      end case;
      return jsonb_build_object('title', db_item.name, 'href', '/files/databases/' || db_item.id,
        'schemaRevision', db_item.schema_revision, 'field', field.name,
        'record', database_record.id, 'recordRevision', database_record.revision,
        'previousValue', cell.value, 'newValue', operation->'value');
    when 'change_admin_workbook' then
      if not (p_properties ? 'changes') then raise exception 'Specify the cells to edit.' using errcode = 'PT422'; end if;
      select * into workbook from public.workspace_workbooks where id = p_target and deleted_at is null for no key update;
      if not found then raise exception 'The Workbook is unavailable. Review it in Files.' using errcode = 'PT422'; end if;
      select * into sheet from workspace_workbook_private.sheets s
      where s.workbook_id = p_target and s.id = (p_properties->>'sheetId')::uuid;
      if not found or sheet.grid_revision is distinct from (p_properties->>'expectedGridRevision')::bigint then
        raise exception 'The worksheet grid changed. Review the current worksheet.' using errcode = 'PT422';
      end if;
      if jsonb_typeof(p_properties->'changes') is distinct from 'array'
        or jsonb_array_length(p_properties->'changes') not between 1 and 50 then
        raise exception 'Choose between 1 and 50 worksheet cells.' using errcode = 'PT422';
      end if;
      if exists (select 1 from jsonb_to_recordset(p_properties->'changes') coordinate("row" integer,"column" integer)
        group by coordinate."row",coordinate."column" having count(*)>1) then
        raise exception 'Each worksheet cell may be edited only once per proposal.' using errcode='PT422';
      end if;
      begin
        perform workspace_workbook_private.assert_cell_batch(p_properties->'changes');
      exception when invalid_parameter_value then
        raise exception using message=sqlerrm, errcode='PT422';
      end;
      select jsonb_agg(jsonb_build_object('row', edit."row", 'column', edit."column",
        'before', saved.input, 'after', edit.input, 'version', coalesce(saved.version, 0)) order by edit."row", edit."column"),
        count(*) filter (where saved.sheet_id is null)
      into edits, added_coordinates
      from jsonb_to_recordset(p_properties->'changes') as edit("row" integer, "column" integer, input text, "expectedVersion" bigint)
      left join workspace_workbook_private.cells saved on saved.sheet_id = sheet.id
        and saved.row_number = edit."row" and saved.column_number = edit."column"
      where coalesce(saved.version, 0) = edit."expectedVersion"
        and edit."row" between 1 and sheet.row_count and edit."column" between 1 and sheet.column_count;
      if jsonb_array_length(edits) is distinct from jsonb_array_length(p_properties->'changes') then
        raise exception 'A worksheet cell moved or changed. Review its current value.' using errcode = 'PT422';
      end if;
      begin
        perform workspace_workbook_private.assert_cell_capacity(workbook.id,added_coordinates);
      exception when check_violation then
        raise exception using message=sqlerrm, errcode='PT422';
      end;
      return jsonb_build_object('title', workbook.title, 'href', '/files/workbooks/' || workbook.id,
        'worksheet', sheet.name, 'gridRevision', sheet.grid_revision, 'cells', edits);
    else
      raise exception 'Unknown Files operation' using errcode = '22023';
  end case;
end;
$$;
revoke all on function private.admin_agent_files_review(text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create function private.apply_admin_agent_files(p_id uuid, p_tool text, p_target uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  result jsonb;
  record_id uuid := coalesce(p_target, p_id);
begin
  case p_tool
    when 'create_admin_database' then
      result := public.workspace_database_create(p_id, p_properties->>'name', (p_properties->>'folderId')::uuid, p_id);
    when 'change_admin_database' then
      result := public.workspace_database_change(p_target, p_id,
        case when p_properties#>>'{operation,type}' in ('add-field', 'insert-field', 'add-record')
          then (p_properties->'operation') || jsonb_build_object('id', p_id)
          else p_properties->'operation' end);
    when 'create_admin_workbook' then
      result := public.create_workspace_workbook(p_id, p_properties->>'title', (p_properties->>'folderId')::uuid);
    when 'change_admin_workbook' then
      result := public.patch_workspace_workbook(p_target, p_id, jsonb_build_object(
        'type', 'edit-cells', 'sheetId', p_properties->'sheetId',
        'expectedGridRevision', p_properties->'expectedGridRevision',
        'changes', (select jsonb_agg(jsonb_build_object('row', change->'row', 'column', change->'column',
          'input', change->'input', 'expectedVersion', change->'expectedVersion'))
          from jsonb_array_elements(p_properties->'changes') change)
      ));
    else
      raise exception 'Unknown Files operation' using errcode = '22023';
  end case;
  if result->>'status' = 'conflict' then
    raise exception 'The Files item changed. Request a fresh proposal.' using errcode = 'PT409';
  end if;
  return jsonb_build_object('record', jsonb_build_object('id', record_id),
    'href', case when p_tool in ('create_admin_database', 'change_admin_database') then '/files/databases/' else '/files/workbooks/' end || record_id);
end;
$$;
revoke all on function private.apply_admin_agent_files(uuid,text,uuid,jsonb) from public, anon, authenticated, service_role;

create or replace function public.propose_admin_agent_write(
  p_thread uuid, p_message text, p_tool text, p_target uuid, p_revision bigint,
  p_properties jsonb, p_messages jsonb, p_first_message text, p_expected_updated_at timestamptz,
  p_model uuid, p_reasoning text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_thread public.admin_ai_chat_threads;
  v_id uuid;
  v_kind text;
  v_record jsonb;
  v_previous jsonb := '{}'::jsonb;
  v_review jsonb;
  v_skill_citations jsonb;
  v_properties jsonb := p_properties - '_skillRevisionIds';
  v_skill_ids uuid[] := ARRAY(
    select value::uuid from jsonb_array_elements_text(coalesce(p_properties->'_skillRevisionIds', '[]'::jsonb))
  );
begin
  perform admin_operations.assert_actor();
  if nullif((select auth.jwt())->>'client_id','') is not null then raise exception 'Staff browser access required' using errcode='42501'; end if;
  v_kind := regexp_replace(p_tool, '^(create|change)_admin_', '');
  if (p_tool like 'create_%' and (p_target is not null or p_revision is not null))
    or (p_tool like 'change_%' and (p_target is null or p_revision is null)) then
    raise exception 'Invalid write target' using errcode='22023';
  end if;

  select * into v_thread from public.admin_ai_chat_threads where id=p_thread for update;
  if found then
    if v_thread.user_id<>(select auth.uid()) or v_thread.archived_at is not null
       or v_thread.updated_at is distinct from p_expected_updated_at then
      raise exception 'Conversation changed' using errcode='40001';
    end if;
    update public.admin_ai_chat_threads
    set messages=p_messages, model_profile_id=coalesce(model_profile_id,p_model), updated_at=clock_timestamp()
    where id=p_thread;
  elsif p_expected_updated_at is not null then
    raise exception 'Conversation changed' using errcode='40001';
  else
    insert into public.admin_ai_chat_threads(id, user_id, title, first_message, messages, model_profile_id, reasoning_effort)
    values(p_thread, (select auth.uid()), left(trim(p_first_message),100),p_first_message,p_messages,p_model,p_reasoning);
  end if;
  perform 1 from public.admin_agent_write_tools where tool_name=p_tool and enabled for share;
  if not found then raise exception 'Agent write tool disabled' using errcode='42501'; end if;
  perform private.require_current_admin_agent_skills(v_skill_ids);
  -- Store attribution on the actor's receipt. Procedure content remains in
  -- Files and publication is still rechecked before a write.
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,
    'revision',document_revision,'documentId',document_id) order by id),'[]')
  into v_skill_citations from public.workspace_skill_revisions where id=any(v_skill_ids);
  v_review := private.admin_agent_write_review(p_tool, p_target, v_properties, false);
  if p_target is not null and v_review is null then
    v_record := public.admin_work_item_read(v_kind,p_target);
    if (v_record->>'revision')::bigint is distinct from p_revision then
      raise exception 'Work item changed' using errcode='40001';
    end if;
    select coalesce(jsonb_object_agg(field, (v_record->'record')->field),'{}')
    into v_previous from jsonb_object_keys(v_properties) as fields(field);
  end if;

  update public.admin_agent_write_proposals set state='expired',decided_at=now()
    where thread_id=p_thread and state='pending' and expires_at<=now();
  insert into public.admin_agent_write_proposals(thread_id,user_id,message_id,tool_name,target_id,target_revision,properties,previous_values,domain_review,skill_revision_ids,skill_citations)
  values(p_thread,(select auth.uid()),p_message,p_tool,p_target,p_revision,v_properties,v_previous,v_review,v_skill_ids,v_skill_citations)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.propose_admin_agent_write(uuid,text,text,uuid,bigint,jsonb,jsonb,text,timestamptz,uuid,text) from public, anon;
grant execute on function public.propose_admin_agent_write(uuid,text,text,uuid,bigint,jsonb,jsonb,text,timestamptz,uuid,text) to authenticated;

create or replace function public.decide_admin_agent_write(p_id uuid, p_thread uuid, p_approve boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_proposal public.admin_agent_write_proposals;
  v_result jsonb;
  v_state text;
  v_failure text;
  v_actor uuid;
  v_review jsonb;
begin
  v_actor := admin_operations.assert_actor();
  if nullif((select auth.jwt())->>'client_id','') is not null then raise exception 'Staff browser access required' using errcode='42501'; end if;
  -- The same lock order is used for creating proposals and deciding them.
  perform 1 from public.admin_ai_chat_threads where id=p_thread and user_id=(select auth.uid()) and archived_at is null for update;
  if not found then raise exception 'Conversation unavailable' using errcode='42501'; end if;
  select * into v_proposal from public.admin_agent_write_proposals
    where id=p_id and thread_id=p_thread and user_id=(select auth.uid()) for update;
  if not found then raise exception 'Proposal unavailable' using errcode='42501'; end if;
  if v_proposal.state<>'pending' then return v_proposal.state; end if;
  if p_approve is distinct from true then
    v_state := 'declined';
  elsif v_proposal.expires_at<=clock_timestamp() then
    v_state := 'expired';
  else
    perform 1 from public.admin_agent_write_tools where tool_name=v_proposal.tool_name and enabled for share;
    if not found then
      v_state := 'failed';
      v_failure := 'This Agent write tool is disabled.';
    else
      begin
        -- An operator editing their own Staff row needs the write lock before
        -- actor verification takes its shared lock.
        if v_proposal.tool_name='change_admin_staff' and v_proposal.target_id=v_actor then
          perform 1 from public.staff where id=v_actor for no key update nowait;
        end if;
        perform private.require_staff_absence_actor(v_actor);
        perform private.require_current_admin_agent_skills(v_proposal.skill_revision_ids);
        v_review := private.admin_agent_write_review(v_proposal.tool_name, v_proposal.target_id, v_proposal.properties, true);
        if v_review is distinct from v_proposal.domain_review then
          raise exception 'Reviewed facts changed' using errcode = 'PT409';
        end if;
        if v_proposal.expires_at <= clock_timestamp() then
          raise exception 'Proposal expired' using errcode = 'PT410';
        end if;
        perform set_config('app.admin_agent_write', 'true', true);
        perform set_config('app.admin_agent_proposal_id', p_id::text, true);
        v_result := private.apply_admin_agent_write_operation(
          p_id, v_proposal.tool_name, v_proposal.target_id, v_proposal.target_revision, v_proposal.properties
        );
        -- A native writer can still wait for locks after preview. Rolling back
        -- this subtransaction also rolls back its events and queued side effects.
        if v_proposal.expires_at <= clock_timestamp() then
          raise exception 'Proposal expired' using errcode = 'PT410';
        end if;
        perform set_config('app.admin_agent_write', '', true);
        perform set_config('app.admin_agent_proposal_id', '', true);
        v_state := 'applied';
      exception
        when sqlstate 'PT410' then
          v_state := 'expired';
        when sqlstate 'PT409' or serialization_failure or lock_not_available then
          v_state := 'failed';
          v_failure := 'The record changed or is being edited. Request a fresh proposal.';
        when sqlstate 'PT422' then
          v_state := 'failed';
          v_failure := SQLERRM;
        when check_violation or foreign_key_violation or invalid_parameter_value or no_data_found or unique_violation or invalid_text_representation then
          v_state := 'failed';
          v_failure := 'The proposed change is no longer valid. Request a fresh proposal.';
      end;
    end if;
  end if;
  update public.admin_agent_write_proposals
    set state=v_state, failure=v_failure, decided_at=clock_timestamp(), decided_by_staff_id=v_actor,
        domain_result=case when v_proposal.domain_review is not null and v_state='applied' then v_result end,
        result_id=case when v_state='applied' then (v_result->'record'->>'id')::uuid end
    where id=p_id;
  return v_state;
end $$;
revoke all on function public.decide_admin_agent_write(uuid,uuid,boolean) from public, anon;
grant execute on function public.decide_admin_agent_write(uuid,uuid,boolean) to authenticated;

-- Keep the domain event and the approval receipt joinable after reconnect.
create or replace function private.attribute_admin_agent_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_setting('app.admin_agent_write', true) = 'true' then
    new.payload := new.payload || jsonb_strip_nulls(jsonb_build_object(
      'admin_agent', true, 'admin_agent_proposal_id', nullif(current_setting('app.admin_agent_proposal_id', true), '')
    ));
  end if;
  return new;
end;
$$;

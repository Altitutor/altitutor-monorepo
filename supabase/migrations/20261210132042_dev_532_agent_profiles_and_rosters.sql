alter table public.admin_agent_write_tools
  drop constraint admin_agent_write_tools_tool_name_check,
  add constraint admin_agent_write_tools_tool_name_check check (
    tool_name ~ '^(create|change)_admin_(task|issue|project|document|note|folder|template|database|workbook|student|parent|staff|class|session)$'
    or tool_name in (
      'enrol_admin_student', 'unenrol_admin_student', 'log_admin_student_absence', 'log_admin_staff_absence',
      'link_admin_parent', 'unlink_admin_parent',
      'add_admin_class_staff', 'remove_admin_class_staff',
      'add_admin_session_student', 'remove_admin_session_student', 'add_admin_session_staff', 'remove_admin_session_staff'
    )
  );

create function private.admin_agent_profile_table(p_tool text)
returns text language sql immutable set search_path = '' as $$
  select case regexp_replace(p_tool, '^(create|change)_admin_', '')
    when 'student' then 'students' when 'parent' then 'parents' when 'staff' then 'staff' end;
$$;
revoke all on function private.admin_agent_profile_table(text) from public, anon, authenticated, service_role;

create function private.admin_agent_profile_review(p_tool text, p_id uuid, p_properties jsonb, p_lock boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  target_table text := private.admin_agent_profile_table(p_tool);
  creating boolean := p_tool like 'create_%';
  fields jsonb := p_properties->'profile';
  allowed text[] := array['first_name','last_name','email'];
  availability text[] := array['availability_monday','availability_tuesday','availability_wednesday',
    'availability_thursday','availability_friday','availability_saturday_am','availability_saturday_pm',
    'availability_sunday_am','availability_sunday_pm'];
  phone_key text := case when target_table = 'staff' then 'phone_number' else 'phone' end;
  current_record jsonb;
  reviewed_before jsonb;
  proposed_record jsonb;
  duplicate_ids uuid[];
  phone_owner_conflict text;
  routing jsonb;
  name text;
  normalized_phone text;
  phone_contact public.contacts;
  phone_effect jsonb;
  detached_contacts jsonb;
begin
  if target_table is null then raise exception 'Unknown profile' using errcode = '22023'; end if;
  allowed := allowed || phone_key;
  if target_table = 'students' then
    allowed := allowed || availability || array['birthday','school','curriculum','year_level'];
  elsif target_table = 'staff' then
    allowed := allowed || availability || array['birthday','office_key_number','has_parking_remote','drafting_availability',
      'trial_session_availability','subsidy_interview_availability'];
  end if;
  if jsonb_typeof(fields) is distinct from 'object' or fields = '{}'::jsonb
    or exists (select 1 from jsonb_object_keys(fields) as field(key) where not (key = any(allowed))) then
    raise exception using message = format('Use /%s for status, role, account or other restricted profile changes.', target_table), errcode = 'PT422';
  end if;
  -- Reserve the profile table before its row or contact locks. This keeps
  -- a reviewed email claim stable through apply, including ordinary profile saves.
  if p_lock and (creating or fields->>'email' is not null) then
    execute format('lock table public.%I in share row exclusive mode nowait', target_table);
  end if;
  if not creating then
    -- The actor's own profile lock must allow the losing approval to
    -- record its Staff foreign key without waiting for the winning edit.
    execute format('select to_jsonb(p) from public.%I p where p.id = $1 for %s', target_table,
      case when target_table='staff' and p_id=public.current_staff_id() then 'no key update' else 'update' end)
      into current_record using p_id;
    if current_record is null or current_record->>'deleted_at' is not null then
      raise exception using message = format('This profile is unavailable. Review it in /%s.', target_table), errcode = 'PT422';
    end if;
  end if;
  if fields ? phone_key then
    normalized_phone := public.standardize_phone_e164(nullif(btrim(fields->>phone_key),''));
    if not public.validate_phone_e164(normalized_phone) then
      raise exception 'Check the profile phone number.' using errcode = 'PT422';
    end if;
    fields := fields || jsonb_build_object(phone_key, normalized_phone);
    if p_lock then
      perform 1 from public.contacts contact
      where contact.phone_e164=normalized_phone OR (
        fields->phone_key is distinct from current_record->phone_key AND (
          (target_table='parents' and contact.parent_id=p_id)
          OR (target_table='students' and contact.student_id=p_id)
          OR (target_table='staff' and contact.staff_id=p_id)
        )
      )
      order by contact.id for no key update;
    end if;
    if normalized_phone is not null then
      select * into phone_contact from public.contacts c where c.phone_e164=normalized_phone;
      if found and phone_contact.retired_at is not null then
        raise exception 'This phone is reserved by a retired Messages contact. Review it in Messages.' using errcode='PT422';
      end if;
      if (phone_contact.student_id is not null and (target_table <> 'students' or phone_contact.student_id is distinct from p_id))
        or (phone_contact.parent_id is not null and (target_table <> 'parents' or phone_contact.parent_id is distinct from p_id))
        or (phone_contact.staff_id is not null and (target_table <> 'staff' or phone_contact.staff_id is distinct from p_id)) then
        phone_owner_conflict := format('This phone belongs to another profile. Review /%s/%s.',
          case when phone_contact.student_id is not null then 'students'
            when phone_contact.parent_id is not null then 'parents' else 'staff' end,
          coalesce(phone_contact.student_id,phone_contact.parent_id,phone_contact.staff_id));
        -- A supplied email can identify a different profile of the same kind.
        -- Review both exact identifiers before returning the single-phone match.
        if fields->>'email' is null or not (
          (target_table='students' and phone_contact.student_id is not null)
          or (target_table='parents' and phone_contact.parent_id is not null)
          or (target_table='staff' and phone_contact.staff_id is not null)
        ) then
          raise exception using message=phone_owner_conflict, errcode='PT422';
        end if;
      end if;
      phone_effect := jsonb_build_object('contactId',phone_contact.id, 'contactType',phone_contact.contact_type,
        'effect',case when phone_contact.id is null then 'Create a Messages contact for this phone.'
          when coalesce(phone_contact.student_id,phone_contact.parent_id,phone_contact.staff_id) is null
            then 'Link the existing Messages contact and its conversation history to this profile.'
          else 'Keep the existing phone and Messages contact linked to this profile.' end);
    end if;
  end if;
  if not creating then
    if target_table = 'students'
      and exists (select 1 from unnest(array['first_name','last_name','email']) key
        where fields ? key and fields->key is distinct from current_record->key)
    then
      raise exception using message = format(
        'Review the Student name or email in Student Billing at /students/%s?tab=billing.%s', p_id,
        case when current_record->>'user_id' is not null and fields ? 'email'
          and fields->'email' is distinct from current_record->'email' then
          format(' The email also affects the linked sign-in. Review the AdminWeb identity flow at /students/%s.', p_id)
          else '' end
      ), errcode = 'PT422';
    end if;
    if target_table in ('students','staff') and current_record->>'user_id' is not null and
      ((fields ? 'email' and fields->'email' is distinct from current_record->'email') or
        (fields ? phone_key and fields->phone_key is distinct from current_record->phone_key)) then
      raise exception using message = format('This contact change affects a linked sign-in. Use the AdminWeb identity flow at /%s/%s.', target_table, p_id), errcode = 'PT422';
    end if;
    if fields ? phone_key and fields->phone_key is distinct from current_record->phone_key then
      select coalesce(jsonb_agg(locked.contact order by locked.id),'[]') into detached_contacts
      from (
        select c.id,jsonb_build_object('contactId',c.id,'phone',c.phone_e164,'appleId',c.email,
          'student',c.student_id,'parent',c.parent_id,'staff',c.staff_id,'retiredAt',c.retired_at) contact
        from public.contacts c
        where (target_table='parents' and c.parent_id=p_id)
          or (target_table='students' and c.student_id=p_id)
          or (target_table='staff' and c.staff_id=p_id)
        order by c.id
      ) locked;
    end if;
    select jsonb_object_agg(key, current_record->key) into reviewed_before from jsonb_object_keys(fields) key;
  end if;
  proposed_record := coalesce(current_record, '{}') || fields;
  if nullif(btrim(proposed_record->>'first_name'), '') is null
    or nullif(btrim(proposed_record->>'last_name'), '') is null and target_table = 'staff'
    or (fields->>'email' is not null and fields->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
    or (fields->>'year_level' is not null and (fields->>'year_level')::integer not between 1 and 12)
    or (fields->>'curriculum' is not null and fields->>'curriculum' not in ('SACE','IB','PRESACE','PRIMARY','MEDICINE')) then
    raise exception 'Check the profile name, contact details, curriculum or year level.' using errcode = 'PT422';
  end if;

  if creating or fields ? 'email' or fields ? phone_key then
    execute format(
      'with matches as (
        select id,case when (nullif($2, '''') is not null and lower(btrim(p.email)) = lower(btrim($2)))
          or (nullif($3, '''') is not null and regexp_replace(p.%I, ''[^0-9]'', '''', ''g'') = regexp_replace($3, ''[^0-9]'', '''', ''g''))
          then 0
          when $4 and lower(btrim(p.first_name)) = lower(btrim($5))
            and lower(btrim(p.last_name)) = lower(btrim(coalesce($6, ''''))) then 1 end strength
        from public.%I p where id is distinct from $1
      ) select array_agg(id order by id) from matches where strength=(select min(strength) from matches)',
      phone_key, target_table
    ) into duplicate_ids using p_id, proposed_record->>'email', proposed_record->>phone_key, creating,
      proposed_record->>'first_name', proposed_record->>'last_name';
    if cardinality(duplicate_ids)>1 then
      raise exception 'Several profiles match the supplied details. Ask which existing record the operator means.'
        using errcode='PT422';
    elsif phone_owner_conflict is not null then
      raise exception using message=phone_owner_conflict, errcode='PT422';
    elsif cardinality(duplicate_ids)=1 then
      raise exception using message = format('A matching profile already exists. Review /%s/%s before making this change.',
        target_table, duplicate_ids[1]), errcode = 'PT422';
    end if;
  end if;

  if target_table = 'parents' and fields ? 'email' and not creating then
    perform 1 from public.parents_students ps where ps.parent_id=p_id order by ps.id for share;
    perform 1 from public.students s where s.id in (
      select ps.student_id from public.parents_students ps where ps.parent_id=p_id
    ) order by s.id for update nowait;
    perform 1 from public.students_billing b where b.student_id in (
      select ps.student_id from public.parents_students ps where ps.parent_id=p_id
    ) order by b.student_id for share;
    select coalesce(jsonb_agg(jsonb_build_object('student', concat_ws(' ', s.first_name, s.last_name), 'studentId', s.id,
      'parentInvoiceEmailsEnabled', coalesce(b.invoice_email_to_parents, true)) order by s.id), '[]')
      into routing from public.parents_students ps join public.students s on s.id = ps.student_id
      left join public.students_billing b on b.student_id = s.id where ps.parent_id = p_id and s.deleted_at is null;
  end if;
  name := concat_ws(' ', proposed_record->>'first_name', proposed_record->>'last_name');
  return jsonb_strip_nulls(jsonb_build_object('title', name,
    'href', case when p_id is not null then '/' || target_table || '/' || p_id end,
    'recordVersion', current_record->'updated_at', 'futureInvoiceRecipients', routing, 'phoneContact',phone_effect,
    'previouslyLinkedMessagesContacts',detached_contacts,
    'role', case when creating and target_table = 'staff' then 'TUTOR' end,
    'status', case when creating and target_table='staff' then 'ACTIVE'
      when creating and target_table='students' then 'TRIAL' end))
    || jsonb_build_object('profile', fields, 'previousProfile', reviewed_before);
end;
$$;
revoke all on function private.admin_agent_profile_review(text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create function private.apply_admin_agent_profile(p_request uuid, p_tool text, p_id uuid, p_properties jsonb, p_review jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  target_table text := private.admin_agent_profile_table(p_tool);
  fields jsonb := p_properties->'profile';
  assignments text;
  columns text;
  result_id uuid := coalesce(p_id,p_request);
  previous_contact text := current_setting('app.admin_agent_reviewed_phone_contact',true);
begin
  perform set_config('app.admin_agent_reviewed_phone_contact',coalesce(p_review#>>'{phoneContact,contactId}',''),true);
  -- The same base-table mutations back the ordinary AdminWeb profile forms.
  -- Use their normal defaults and triggers, with only the reviewed fields.
  if p_id is null then
    fields := fields || jsonb_build_object('id', result_id, 'last_name', coalesce(fields->>'last_name', ''));
    if target_table = 'staff' then
      fields := fields || '{"role":"TUTOR","status":"ACTIVE","user_id":null}'::jsonb;
    elsif target_table = 'students' then
      fields := fields || jsonb_build_object('status','TRIAL','created_by',admin_operations.assert_actor());
    end if;
    select string_agg(format('%I', key), ', ' order by key) into columns from jsonb_object_keys(fields) key;
    execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
      target_table, columns, columns, target_table) using fields;
  else
    select string_agg(format('%I = patch.%I', key, key), ', ' order by key)
      into assignments from jsonb_object_keys(fields) key;
    execute format('update public.%I set %s from jsonb_populate_record(null::public.%I, $1) patch where %I.id = $2',
      target_table, assignments, target_table, target_table) using fields, result_id;
  end if;
  perform set_config('app.admin_agent_reviewed_phone_contact',coalesce(previous_contact,''),true);
  return jsonb_build_object('record', jsonb_build_object('id',result_id), 'href','/' || target_table || '/' || result_id);
end;
$$;
revoke all on function private.apply_admin_agent_profile(uuid,text,uuid,jsonb,jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_parent_relationship_review(p_tool text, p_parent uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  parent public.parents;
  student public.students;
  relationship uuid;
  supplier boolean;
  linking boolean := p_tool = 'link_admin_parent';
begin
  select * into student from public.students where id = (p_properties->>'student_id')::uuid and deleted_at is null for update;
  if not found then raise exception 'The Student is unavailable.' using errcode = 'PT422'; end if;
  select * into parent from public.parents where id = p_parent and deleted_at is null for update;
  if not found then raise exception 'The Parent is unavailable.' using errcode = 'PT422'; end if;
  select id into relationship from public.parents_students where parent_id = parent.id and student_id = student.id for update;
  select coalesce(invoice_email_to_parents, true) into supplier
    from public.students_billing where student_id = student.id for share;
  return jsonb_build_object('title', concat_ws(' ', parent.first_name, parent.last_name),
    'href', '/parents/' || parent.id, 'student', concat_ws(' ', student.first_name, student.last_name),
    'currentRelationship', relationship, 'alreadyCurrent', (relationship is not null) = linking,
    'futureBilling', case when not coalesce(supplier, true) or nullif(btrim(parent.email), '') is null
      then 'No change to invoice email routing under current preferences and contact details.'
      when linking then 'Parent email is eligible for future invoice notifications under current preferences.'
      else 'This relationship will no longer supply the Parent email for future invoice notifications.' end,
    'parentEmail', parent.email);
end;
$$;
revoke all on function private.admin_agent_parent_relationship_review(text,uuid,jsonb) from public, anon, authenticated, service_role;

create function private.apply_admin_agent_parent_relationship(p_tool text, p_parent uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  student_id_to_change uuid := (p_properties->>'student_id')::uuid;
  change_count bigint;
begin
  if p_tool = 'link_admin_parent' then
    insert into public.parents_students(parent_id, student_id) values(p_parent, student_id_to_change)
      on conflict (parent_id, student_id) do nothing;
  else
    delete from public.parents_students where parent_id = p_parent and student_id = student_id_to_change;
  end if;
  get diagnostics change_count = row_count;
  return jsonb_build_object('record', jsonb_build_object('id', p_parent), 'href', '/parents/' || p_parent,
    'summary', case when change_count = 0 then 'The relationship is already in the requested state.' end);
end;
$$;
revoke all on function private.apply_admin_agent_parent_relationship(text,uuid,jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_validate_class_schedule(schedule jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  recurring boolean := schedule->>'schedule_type'='RECURRING';
  date_pattern constant text := '^\d{4}-\d{2}-\d{2}$';
  clock_pattern constant text := '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$';
  slots jsonb;
begin
  if nullif(btrim(schedule->>'timezone'),'') is null or schedule->>'effective_from' is null
    or coalesce(schedule->>'status','') not in ('ACTIVE','INACTIVE')
    or coalesce(schedule->>'session_type','') not in ('CLASS','HOMEWORK_HELP') then
    raise exception 'Enter the Class type, status, effective date and timezone explicitly.' using errcode='PT422';
  end if;
  if (schedule->>'start_date' ~ date_pattern and schedule->>'end_date' ~ date_pattern
    and schedule->>'effective_from' ~ date_pattern and schedule->>'schedule_type' in ('RECURRING','CUSTOM')) is not true then
    raise exception 'Enter the timetable date range and schedule type.' using errcode='PT422';
  end if;
  if recurring and (schedule->>'anchor_date' ~ date_pattern and jsonb_typeof(schedule->'frequency_weeks')='number'
    and schedule->>'frequency_weeks' in ('1','2')) is not true then
    raise exception 'Enter the recurring timetable anchor and frequency.' using errcode='PT422';
  end if;
  if schedule->>'session_type'='CLASS' and nullif(btrim(schedule->>'subject_id'),'') is null then
    raise exception 'A Class Subject is required.' using errcode='PT422';
  end if;
  if schedule->>'session_type'='HOMEWORK_HELP' and
    (schedule->>'subject_id' is not null or schedule->>'billing_type' is not null) then
    raise exception 'Homework Help cannot have a Subject or billing type.' using errcode='PT422';
  end if;
  slots := case when recurring then schedule->'recurring_rows' else schedule->'custom_sessions' end;
  if jsonb_typeof(slots) is distinct from 'array' then
    raise exception 'Enter the timetable slots.' using errcode='PT422';
  end if;
  if jsonb_array_length(slots) not between 1 and (case when recurring then 14 else 50 end) or exists (
    select 1 from jsonb_array_elements(slots) slot where (
      slot->>'start_time' ~ clock_pattern and slot->>'end_time' ~ clock_pattern and
      case when recurring then jsonb_typeof(slot->'day_of_week')='number' and slot->>'day_of_week' ~ '^[0-6]$'
        and case when slot->>'position' is null then true
          when slot->>'position' ~ '^-?[0-9]{1,5}$' then (slot->>'position')::integer between -32768 and 32767
          else false end
        else slot->>'date' ~ date_pattern end
    ) is not true
  ) then
    raise exception 'Each timetable slot needs its required weekday or date and valid start and end times.' using errcode='PT422';
  end if;
end;
$$;
revoke all on function private.admin_agent_validate_class_schedule(jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_class_schedule_review(p_tool text, p_target uuid, p_properties jsonb, p_lock boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  schedule jsonb := p_properties->'schedule';
  reviewed_class_id uuid := coalesce(p_target, (schedule->>'class_id')::uuid);
  existing public.classes;
  matching_class public.classes;
  proposed_slots jsonb;
  plan jsonb;
  occurrences jsonb;
  roster jsonb;
  cancellations jsonb;
  cancelled_bookings jsonb;
  inactive_cancellations jsonb;
  session_type_changes jsonb;
  unrelated_session_id uuid;
  protected_session_id uuid;
  retained_billing jsonb;
  notice_recipients jsonb;
  billed_session_id uuid;
  conflicting_roster boolean;
  financial_assignments uuid[];
  proposed_billing public.billing_type := case when schedule->>'session_type'='CLASS'
    then coalesce(schedule->>'billing_type','CLASS')::public.billing_type end;
begin
  if reviewed_class_id is null or jsonb_typeof(schedule) is distinct from 'object' then
    raise exception 'Enter the Class schedule.' using errcode = 'PT422';
  end if;
  perform private.admin_agent_validate_class_schedule(schedule);
  if schedule->>'session_type'='CLASS' then
    perform 1 from public.subjects where id=(schedule->>'subject_id')::uuid and deleted_at is null for share;
    if not found then
      raise exception 'The Class Subject is unavailable. Review it in Subjects before changing the timetable.' using errcode='PT422';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(reviewed_class_id::text, 0));
  if p_tool = 'create_admin_class' and p_lock then lock table public.classes in share row exclusive mode; end if;
  select * into existing from public.classes where id = reviewed_class_id for update;
  if p_lock then
    -- Freeze overlapping time slots and attendance claims while the reviewed plan is applied.
    begin
      lock table public.sessions, public.sessions_students, public.sessions_staff in exclusive mode nowait;
    exception when lock_not_available then
      raise exception 'A timetable or roster is changing. Review the current schedule again.' using errcode='PT409';
    end;
  end if;
  if p_tool = 'create_admin_class' and existing.id is not null then
    raise exception using message = format('This Class already exists. Review it at /classes/%s.', existing.id), errcode = 'PT422';
  end if;
  if p_tool = 'change_admin_class' and (existing.id is null or existing.deleted_at is not null) then
    raise exception 'The Class is unavailable.' using errcode = 'PT422';
  end if;

  begin
    plan := public.preview_class_schedule(schedule || jsonb_build_object('class_id', reviewed_class_id));
  exception when raise_exception or invalid_parameter_value or invalid_text_representation then
    raise exception using message = SQLERRM, errcode = 'PT422';
  end;
  if p_tool = 'create_admin_class' then
    select jsonb_agg(jsonb_build_array(slot.start_at,slot.end_at) order by slot.start_at,slot.end_at)
    into proposed_slots
    from jsonb_to_recordset(plan->'occurrences') slot(start_at timestamptz,end_at timestamptz);
    select c.* into matching_class from public.classes c
    where c.session_type::text = schedule->>'session_type'
      and c.subject_id is not distinct from (schedule->>'subject_id')::uuid
      and lower(coalesce(btrim(c.cohort_label),'')) = lower(coalesce(btrim(schedule->>'cohort_label'),''))
      and c.session_start_date = (schedule->>'start_date')::date
      and c.session_end_date = (schedule->>'end_date')::date
      and proposed_slots = (
        select jsonb_agg(jsonb_build_array(slot.start_at,slot.end_at) order by slot.start_at,slot.end_at)
        from (
          select distinct
            coalesce(s.original_start_at,s.start_at) start_at,
            coalesce(s.original_end_at,s.end_at) end_at
          from public.sessions s
          where s.class_id=c.id and s.type=c.session_type
            and s.schedule_origin in ('GENERATED','CUSTOM','EXCEPTION')
            and s.calendar_tombstone_until is null
            and (s.deleted_at is null or c.deleted_at is not null)
        ) slot
      )
    order by (c.deleted_at is not null or c.status='INACTIVE'),c.id
    limit 1;
    if matching_class.id is not null then
      raise exception using message = case when matching_class.deleted_at is not null
        then 'A matching Class is archived. Review it in Deleted Records.'
        when matching_class.status='INACTIVE'
        then format('A matching Class is inactive. Review it at /classes/%s.', matching_class.id)
        else format('A matching Class already exists. Review it at /classes/%s.', matching_class.id)
      end, errcode = 'PT422';
    end if;
  end if;
  -- The revision trigger retypes all attached Sessions in the range. An
  -- unrelated standalone Session needs independent review before that write.
  select s.id into unrelated_session_id from public.sessions s
  where s.class_id=existing.id and s.type not in ('CLASS','HOMEWORK_HELP')
    and (s.start_at at time zone (schedule->>'timezone'))::date
      between (schedule->>'effective_from')::date and (schedule->>'end_date')::date
  order by s.start_at,s.id limit 1;
  if unrelated_session_id is not null then
    raise exception using message=format('This timetable would change the type of an attached Session. Review it at /sessions/%s.',unrelated_session_id),
      errcode='PT422';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('session',s.id,'start_at',s.start_at,'end_at',s.end_at,
    'previousType',s.type,'newType',schedule->>'session_type') order by s.start_at,s.id),'[]')
  into session_type_changes from public.sessions s
  where s.class_id=existing.id and s.type::text is distinct from schedule->>'session_type'
    and (s.start_at at time zone (schedule->>'timezone'))::date
      between (schedule->>'effective_from')::date and (schedule->>'end_date')::date;

  -- The native plan supplies the schedule hash and generated slots. Compare
  -- room and roster conflicts using the occurrences that will actually live.
  plan := jsonb_set(plan, '{conflicts}', (select coalesce(jsonb_agg(conflict), '[]')
    from jsonb_array_elements(plan->'conflicts') conflict where conflict->>'type' not in ('ROOM','TUTOR','STUDENT')));
  if jsonb_array_length(plan->'conflicts') > 0 then
    raise exception using message = coalesce(plan#>>'{conflicts,0,message}', 'Review the Class timetable conflicts.'), errcode = 'PT422';
  end if;
  if exists (
    select 1 from public.sessions s where s.class_id=existing.id and s.deleted_at is not null
      and ((s.start_at at time zone (schedule->>'timezone'))::date between
        (schedule->>'effective_from')::date and (schedule->>'end_date')::date
        or ((s.start_at at time zone (schedule->>'timezone'))::date >= (schedule->>'effective_from')::date
          and s.type in ('CLASS','HOMEWORK_HELP') and public.is_pristine_generated_class_session(s.id))
        or exists (
          select 1 from jsonb_array_elements(plan->'occurrences') slot where
            (s.start_at,s.end_at)=((slot->>'start_at')::timestamptz,(slot->>'end_at')::timestamptz)
            or (s.is_schedule_exception and (s.original_start_at,s.original_end_at)=
              ((slot->>'start_at')::timestamptz,(slot->>'end_at')::timestamptz))
        ))
  ) then
    raise exception using message = format('This timetable includes a retired Session. Review the schedule or restore its Session at /classes/%s.',existing.id), errcode='PT422';
  end if;
  if octet_length(plan::text) > 28000 then
    raise exception using message = format('Review this larger timetable at %s.',coalesce('/classes/' || existing.id,'/classes')), errcode='PT422';
  end if;
  begin
    perform 1 from public.classes_students a where a.class_id = existing.id order by a.id for share nowait;
    perform 1 from public.classes_staff a where a.class_id = existing.id order by a.id for share nowait;
  exception when lock_not_available then
    raise exception 'The Class roster is changing. Review the current timetable again.' using errcode='PT409';
  end;
  perform 1 from public.students s where exists (
    select 1 from public.classes_students a where a.class_id = existing.id and a.student_id = s.id
  ) order by s.id for share nowait;
  perform 1 from public.sessions s where s.class_id = existing.id order by s.id for update;
  perform 1 from public.sessions_students a where a.session_id in (
    select s.id from public.sessions s where s.class_id = existing.id
  ) order by a.id for update;
  if exists (
    select 1 from jsonb_array_elements(plan->'occurrences') occurrence
    join public.sessions s on s.class_id=existing.id and (
      (s.start_at,s.end_at)=((occurrence->>'start_at')::timestamptz,(occurrence->>'end_at')::timestamptz)
      or (s.is_schedule_exception and (s.original_start_at,s.original_end_at)=
        ((occurrence->>'start_at')::timestamptz,(occurrence->>'end_at')::timestamptz))
    )
    group by occurrence having count(*) > 1
  ) then
    raise exception using message = format('More than one Session matches the timetable slot. Review the schedule at /classes/%s.',existing.id), errcode='PT422';
  end if;

  begin
    perform 1 from public.tutor_logs tl join public.sessions s on s.id=tl.session_id
      where s.class_id=existing.id order by tl.id for share of tl nowait;
    perform 1 from public.tutor_logs_student_attendance a join public.tutor_logs tl on tl.id=a.tutor_log_id
      join public.sessions s on s.id=tl.session_id where s.class_id=existing.id order by a.id for share of a nowait;
  exception when lock_not_available then
    raise exception 'Session attendance is being updated. Refresh the Class timetable and request a fresh review.' using errcode='PT409';
  end;

  if exists (
    with slots as (
      select (slot->>'start_at')::timestamptz starts,(slot->>'end_at')::timestamptz ends
      from jsonb_array_elements(plan->'occurrences') slot
    ), ordered as (
      select starts, ends, max(ends) over (order by starts,ends rows between unbounded preceding and 1 preceding) previous_end
      from slots
    )
    select 1 from ordered where starts is null or ends is null or not isfinite(starts) or not isfinite(ends)
      or starts>=ends or previous_end>starts
  ) then
    raise exception using message = format('The timetable times overlap after timezone conversion. Review the slots at %s.',
      coalesce('/classes/' || existing.id,'/classes')), errcode='PT422';
  end if;

  if exists (
    with source_slots as (
      select coalesce(raw->>'id', (case when schedule->>'schedule_type'='RECURRING' then raw->>'day_of_week' else (raw->>'date')::date::text end)
        || ':' || (raw->>'start_time') || ':' || (raw->>'end_time')) source_key,raw
      from jsonb_array_elements(case when schedule->>'schedule_type'='RECURRING' then schedule->'recurring_rows'
        else schedule->'custom_sessions' end) raw
    ), unique_sources as (
      select source_key from source_slots group by source_key having count(*)=1
    )
    select 1 from jsonb_array_elements(plan->'occurrences') occurrence
    cross join lateral (select (occurrence->>'start_at')::timestamptz at time zone (schedule->>'timezone') starts,
      (occurrence->>'end_at')::timestamptz at time zone (schedule->>'timezone') ends) local_slot
    where not exists (
      select 1 from source_slots source join unique_sources using (source_key)
      where source.source_key=occurrence->>'source_key' and local_slot.starts::time=(source.raw->>'start_time')::time
        and local_slot.ends::time=(source.raw->>'end_time')::time
        and case when schedule->>'schedule_type'='RECURRING'
          then extract(dow from local_slot.starts)::integer=(source.raw->>'day_of_week')::integer
          else local_slot.starts::date=(source.raw->>'date')::date end
    )
  ) then
    raise exception 'A timetable slot has an ambiguous source or a local time that does not exist in its timezone.' using errcode='PT422';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('placementAt',slot.starts,'scheduledEndAt',slot.ends,
    'start_at',case when prior.is_schedule_exception then prior.start_at else slot.starts end,
    'end_at',case when prior.is_schedule_exception then prior.end_at else slot.ends end,
    'session',prior.id,
    'room',case when prior.is_schedule_exception then prior.room else nullif(occurrence->>'room','') end,
    'active',case when prior.is_schedule_exception then prior.status='ACTIVE' and prior.calendar_tombstone_until is null
      else schedule->>'status'='ACTIVE' end
  ) order by slot.starts,slot.ends),'[]') into occurrences
  from jsonb_array_elements(plan->'occurrences') occurrence
  cross join lateral (select (occurrence->>'start_at')::timestamptz starts,(occurrence->>'end_at')::timestamptz ends) slot
  left join public.sessions prior on prior.class_id=existing.id and (
    (prior.start_at,prior.end_at) = (slot.starts,slot.ends)
    or (prior.is_schedule_exception and (prior.original_start_at,prior.original_end_at) = (slot.starts,slot.ends))
  );
  -- Native revisions can update attached rows, and the core materializer
  -- can also cancel unmatched elapsed rows. Preserve operational history.
  select s.id into protected_session_id
  from public.sessions s
  left join lateral (select occurrence from jsonb_array_elements(occurrences) occurrence
    where (occurrence->>'session')::uuid=s.id limit 1) slot on true
  where s.class_id=existing.id and s.deleted_at is null
    and (s.type in ('CLASS','HOMEWORK_HELP') or slot.occurrence is not null)
    and (
      (s.start_at<=now() and slot.occurrence is null
        and (s.start_at at time zone (schedule->>'timezone'))::date >= (schedule->>'effective_from')::date
        and public.is_pristine_generated_class_session(s.id))
      or (
        (s.start_at<=now() or not public.is_pristine_generated_class_session(s.id))
        and (
          (slot.occurrence is not null and (
            (not s.is_schedule_exception and (s.calendar_tombstone_until is not null
              or (s.room,s.status::text,s.subject_id) is distinct from (
                nullif(slot.occurrence->>'room',''),schedule->>'status',(schedule->>'subject_id')::uuid
              )))
            or (schedule->>'session_type'='CLASS' and exists (
              select 1 from public.classes_students e where e.class_id=existing.id
                and e.enrolled_at<=(slot.occurrence->>'placementAt')::timestamptz
                and (e.unenrolled_at is null or e.unenrolled_at>(slot.occurrence->>'placementAt')::timestamptz)
                and not exists (select 1 from public.sessions_students a
                  where a.session_id=s.id and a.student_id=e.student_id)
            ))
            or exists (
              select 1 from public.classes_staff coverage where coverage.class_id=existing.id
                and coverage.assigned_at<=(slot.occurrence->>'placementAt')::timestamptz
                and (coverage.unassigned_at is null or coverage.unassigned_at>(slot.occurrence->>'placementAt')::timestamptz)
                and not exists (select 1 from public.sessions_staff a
                  where a.session_id=s.id and a.staff_id=coverage.staff_id)
            )
          ))
          or ((s.start_at at time zone (schedule->>'timezone'))::date
              between (schedule->>'effective_from')::date and (schedule->>'end_date')::date
            and ((s.type::text,s.billing_type) is distinct from (schedule->>'session_type',proposed_billing)
              or (schedule->>'session_type'='HOMEWORK_HELP' and s.subject_id is not null)))
        )
      )
    )
  order by s.start_at,s.id limit 1;
  if protected_session_id is not null then
    raise exception using message=format('The timetable would change a past or protected Session. Review it at /sessions/%s.',protected_session_id),
      errcode='PT422';
  end if;

  if exists (select 1 from jsonb_array_elements(occurrences) slot where slot->>'session' is not null
    group by slot->>'session' having count(*) > 1) then
    raise exception using message = format('More than one timetable slot matches the same Session. Review the schedule at /classes/%s.',existing.id), errcode='PT422';
  end if;

  if exists (
    with rooms as (
      select row_number, (slot->>'start_at')::timestamptz starts,(slot->>'end_at')::timestamptz ends,
        lower(slot->>'room') room
      from jsonb_array_elements(occurrences) with ordinality as planned(slot,row_number)
      where slot->'active'='true'::jsonb and nullif(slot->>'room','') is not null
    )
    select 1 from rooms first join rooms second using (room)
    where first.row_number < second.row_number and first.starts < second.ends and first.ends > second.starts
    union all
    select 1 from rooms current_room join public.sessions peer on lower(peer.room)=current_room.room
      and peer.type in ('CLASS','HOMEWORK_HELP') and peer.status='ACTIVE'
      and peer.deleted_at is null and peer.calendar_tombstone_until is null
      and peer.start_at<current_room.ends and peer.end_at>current_room.starts
    where not exists (select 1 from jsonb_array_elements(occurrences) slot where (slot->>'session')::uuid=peer.id)
      and not exists (select 1 from jsonb_array_elements(plan->'removals') r
        where r->>'action'='CANCEL' and (r->>'session_id')::uuid=peer.id)
  ) then
    raise exception using message = format('A room overlaps another Session. Review the timetable at %s.',coalesce('/classes/' || existing.id,'/classes')), errcode='PT422';
  end if;

  if exists (
    with active_slots as (
      select row_number,(slot->>'start_at')::timestamptz starts,(slot->>'end_at')::timestamptz ends
      from jsonb_array_elements(occurrences) with ordinality as planned(slot,row_number)
      where slot->'active'='true'::jsonb
    )
    select 1 from active_slots first join active_slots second on first.row_number<second.row_number
      and first.starts<second.ends and first.ends>second.starts
    union all
    select 1 from active_slots slot join public.sessions peer on peer.class_id=existing.id and peer.status='ACTIVE'
      and peer.deleted_at is null and peer.calendar_tombstone_until is null and peer.start_at<slot.ends and peer.end_at>slot.starts
    where not exists (select 1 from jsonb_array_elements(occurrences) occurrence where (occurrence->>'session')::uuid=peer.id)
      and not exists (select 1 from jsonb_array_elements(plan->'removals') r
        where r->>'action'='CANCEL' and (r->>'session_id')::uuid=peer.id)
  ) then
    raise exception using message = format('Actual Sessions in this Class overlap. Review the timetable at %s.',
      coalesce('/classes/' || existing.id,'/classes')), errcode='PT422';
  end if;

  with projected as (
    select row_number, (slot->>'session')::uuid session_id, (slot->>'placementAt')::timestamptz placement_at,
      (slot->>'start_at')::timestamptz starts,(slot->>'end_at')::timestamptz ends
    from jsonb_array_elements(occurrences) with ordinality as planned(slot,row_number)
    where slot->'active'='true'::jsonb
  ), participants as (
    select slot.*, 'Student' kind, roster.person_id from projected slot cross join lateral (
      select own.student_id person_id from public.classes_students own
      where own.class_id=existing.id and schedule->>'session_type'='CLASS' and own.enrolled_at<=slot.placement_at
        and (own.unenrolled_at is null or own.unenrolled_at>slot.placement_at)
      union
      select a.student_id from public.sessions_students a where a.session_id=slot.session_id
    ) roster
    union all
    select slot.*, 'Staff' kind, roster.person_id from projected slot cross join lateral (
      select own.staff_id person_id from public.classes_staff own
      where own.class_id=existing.id and own.assigned_at<=slot.placement_at
        and (own.unassigned_at is null or own.unassigned_at>slot.placement_at)
        and not exists (select 1 from public.sessions_staff a where a.session_id=slot.session_id
          and a.staff_id=own.staff_id and (a.is_swapped or a.planned_absence))
      union
      select a.staff_id from public.sessions_staff a where a.session_id=slot.session_id
        and not a.is_swapped and not a.planned_absence
    ) roster
  ), other_bookings as (
    select 'Student' kind, a.student_id person_id, a.session_id from public.sessions_students a
    union all
    select 'Staff' kind, a.staff_id person_id, a.session_id from public.sessions_staff a
      where not a.is_swapped and not a.planned_absence
  )
  select exists (
    select 1 from participants first join participants second using (kind,person_id)
    where first.row_number < second.row_number and first.starts < second.ends and first.ends > second.starts
  ) or exists (
    select 1 from participants p join other_bookings booking using (kind,person_id)
    join public.sessions peer on peer.id=booking.session_id and peer.status='ACTIVE'
      and peer.deleted_at is null and peer.calendar_tombstone_until is null
      and peer.start_at<p.ends and peer.end_at>p.starts
    where not exists (select 1 from jsonb_array_elements(occurrences) slot where (slot->>'session')::uuid=peer.id)
      and not exists (select 1 from jsonb_array_elements(plan->'removals') r
        where r->>'action'='CANCEL' and (r->>'session_id')::uuid=peer.id)
  ) into conflicting_roster;
  if conflicting_roster then
    raise exception using message = format('A date-effective Student or Staff assignment overlaps another Session. Review the timetable at /classes/%s.',existing.id), errcode='PT422';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('student',s.id,'name',concat_ws(' ',s.first_name,s.last_name))
    order by s.id),'[]') into notice_recipients
    from public.students s where s.deleted_at is null
      and (schedule->>'end_date')::date >= (now() at time zone 'Australia/Adelaide')::date
      and exists (select 1 from public.classes_students a where a.class_id=existing.id and a.student_id=s.id
        and (a.unenrolled_at is null or a.unenrolled_at > now()));

  select coalesce(jsonb_agg(jsonb_build_object(
    'session', removal->>'session_id', 'start_at', removal->>'start_at',
    'notifications', 'Normal in-app and mobile push Session cancellation notifications may be sent.',
    'students', (select coalesce(jsonb_agg(jsonb_build_object('student', s.id, 'assignment', a.id,
      'name', concat_ws(' ', s.first_name, s.last_name)) order by a.id),'[]')
      from public.sessions_students a join public.students s on s.id=a.student_id
      where a.session_id=(removal->>'session_id')::uuid)
  ) order by removal->>'start_at', removal->>'session_id'),'[]') into cancellations
    from jsonb_array_elements(plan->'removals') removal where removal->>'action'='CANCEL';

  -- The existing materializer also refreshes unmatched, pristine inactive
  -- occurrences. Bind their IDs and prior calendar state in the review.
  select coalesce(jsonb_agg(jsonb_build_object('session',s.id,'start_at',s.start_at,'end_at',s.end_at,
    'previousCalendarCancellationUntil',s.calendar_tombstone_until,
    'effect','Keep the Session inactive and reset its calendar cancellation record to 90 days.'
  ) order by s.start_at,s.id),'[]') into inactive_cancellations
  from public.sessions s where s.class_id=existing.id and s.deleted_at is null
    and s.type in ('CLASS','HOMEWORK_HELP') and s.status is distinct from 'ACTIVE'
    and s.start_at >= (schedule->>'effective_from')::date::timestamp at time zone (schedule->>'timezone')
    and public.is_pristine_generated_class_session(s.id)
    and not exists (select 1 from jsonb_array_elements(occurrences) slot where (slot->>'session')::uuid=s.id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'session', s.id, 'start_at', s.start_at, 'student', a.student_id, 'assignment', a.id,
    'name', concat_ws(' ',student.first_name,student.last_name),
    'previousBilling',coalesce(s.billing_type::text,'Non-billable'),
    'updatedBilling',coalesce(proposed_billing::text,'Non-billable'),
    'previousEligibility',eligibility.previous_chargeable,
    'updatedEligibility',eligibility.updated_chargeable,
    'attendanceRecorded',attendance.recorded,
    'attended',attendance.attended,
    'actualTrial',attendance.trial,
    'assignmentTrial',a.was_trial,
    'plannedAbsence',a.planned_absence,
    'absenceTreatment',treatment.current_treatment,
    'previousPriceBasis',case when eligibility.previous_chargeable then private.admin_agent_future_price_basis(s,a.student_id) end,
    'updatedPriceBasis',case when eligibility.updated_chargeable or
      (eligibility.previous_chargeable and (s.billing_type,s.subject_id) is distinct from (proposed_billing,projected.subject_id))
      then coalesce(case when not eligibility.previous_chargeable and eligibility.updated_chargeable
        then private.admin_agent_require_late_booking_review(s.start_at,'/classes/' || existing.id) end,
      private.admin_agent_future_price_basis(
        jsonb_populate_record(s, jsonb_build_object('billing_type',proposed_billing,'subject_id',projected.subject_id)),a.student_id)) end
  ) order by s.start_at,a.id),'[]') into retained_billing
    from public.sessions s join public.sessions_students a on a.session_id=s.id
      join public.students student on student.id=a.student_id
      cross join lateral (select not s.is_schedule_exception and exists (
          select 1 from jsonb_array_elements(plan->'occurrences') occurrence
          where (s.start_at,s.end_at)=((occurrence->>'start_at')::timestamptz,(occurrence->>'end_at')::timestamptz)
        ) as applies) retained
      cross join lateral (select
        case when schedule->>'session_type'='HOMEWORK_HELP' then null::uuid
          when retained.applies then (schedule->>'subject_id')::uuid else s.subject_id end as subject_id,
        case when retained.applies then schedule->>'status'='ACTIVE'
          else s.status='ACTIVE' and s.calendar_tombstone_until is null end as active
      ) projected
      cross join lateral (select coalesce(bool_or(tlsa.attended),false) attended,
        coalesce(bool_or(tlsa.was_trial),false) trial, count(*) > 0 recorded
        from public.tutor_logs tl join public.tutor_logs_student_attendance tlsa on tlsa.tutor_log_id=tl.id
        where tl.session_id=s.id and tlsa.student_id=a.student_id
      ) attendance
      cross join lateral (select public.derive_session_absence_billing_treatment(a.planned_absence,a.is_credited,
        a.is_rescheduled,a.absence_billing_treatment) as current_treatment
      ) treatment
      cross join lateral (select
        public.session_billing_obligation_is_chargeable(s.status='ACTIVE' and s.calendar_tombstone_until is null,
          s.billing_type,a.was_trial,attendance.trial,attendance.attended,a.planned_absence,treatment.current_treatment)
          as previous_chargeable,
        public.session_billing_obligation_is_chargeable(projected.active,proposed_billing,a.was_trial,
          attendance.trial,attendance.attended,a.planned_absence,treatment.current_treatment)
          as updated_chargeable
      ) eligibility
    where s.class_id=existing.id and s.deleted_at is null
      and (s.billing_type,s.subject_id,s.status='ACTIVE' and s.calendar_tombstone_until is null)
        is distinct from (proposed_billing,projected.subject_id,projected.active)
      and (s.start_at at time zone (schedule->>'timezone'))::date between
        coalesce((schedule->>'effective_from')::date,(schedule->>'start_date')::date) and (schedule->>'end_date')::date
      and not exists (select 1 from jsonb_array_elements(plan->'removals') removal
        where removal->>'action'='CANCEL' and (removal->>'session_id')::uuid=s.id);

  select (effect->>'session')::uuid into billed_session_id
  from jsonb_array_elements(retained_billing) effect
  where effect->'previousEligibility'='true'::jsonb
    and (effect->'updatedEligibility'='true'::jsonb or effect->>'updatedBilling'<>effect->>'previousBilling'
      or jsonb_typeof(effect->'updatedPriceBasis')='object')
    and private.admin_agent_reviewed_booking_charge(effect->'previousPriceBasis') is distinct from
        private.admin_agent_reviewed_booking_charge(effect->'updatedPriceBasis')
  order by effect->>'start_at',effect->>'assignment' limit 1;
  if billed_session_id is not null then
    raise exception using message = format('This timetable change can reprice a booked Session. Review it in AdminWeb at /sessions/%s.',billed_session_id), errcode='PT422';
  end if;

  financial_assignments := array(
    select (effect->>'assignment')::uuid from jsonb_array_elements(retained_billing) effect
    where effect->'previousEligibility' is distinct from effect->'updatedEligibility'
      or effect->'previousPriceBasis' is distinct from effect->'updatedPriceBasis'
    union
    select a.id from jsonb_array_elements(cancellations) cancellation
    join public.sessions_students a on a.session_id=(cancellation->>'session')::uuid
  );
  perform private.admin_agent_require_no_invoice_reservation(assignment)
    from unnest(financial_assignments) assignment;
  perform 1 from public.session_billing_adjustments adjustment
    where adjustment.sessions_students_id = any(financial_assignments) order by adjustment.id for share;
  perform 1 from public.invoice_items i join public.invoices invoice on invoice.id=i.invoice_id
    where i.sessions_students_id = any(financial_assignments) order by i.id for share of i, invoice;
  select a.session_id into billed_session_id
    from public.sessions_students a
    where a.id = any(financial_assignments)
      and (
        exists (select 1 from public.invoice_items i join public.invoices invoice on invoice.id=i.invoice_id
          where i.sessions_students_id=a.id and i.deleted_at is null and invoice.deleted_at is null
            and invoice.status in ('draft','open','paid') and not i.is_fee and not i.is_subsidy)
        or exists (select 1 from public.session_billing_adjustments adjustment
          where adjustment.sessions_students_id=a.id and adjustment.status <> 'superseded')
      )
    order by a.id limit 1;
  if billed_session_id is not null then
    raise exception using message = format('The timetable change affects an existing invoice or adjustment. Review billing in Session Details at /sessions/%s before changing the Class.', billed_session_id), errcode='PT422';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('session',s.id,'assignment',a.id,'student',a.student_id,
    'name',concat_ws(' ',st.first_name,st.last_name),
    'previousPriceBasis',private.admin_agent_future_price_basis(s,a.student_id)
  ) order by s.start_at,a.id),'[]') into cancelled_bookings
  from jsonb_array_elements(cancellations) cancellation
  join public.sessions s on s.id=(cancellation->>'session')::uuid
  join public.sessions_students a on a.session_id=s.id
  join public.students st on st.id=a.student_id
  where public.session_student_is_chargeable(a.id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'actual_start_at', occurrence->>'start_at',
    'actual_end_at', occurrence->>'end_at',
    'scheduled_start_at', case when occurrence->>'start_at' is distinct from occurrence->>'placementAt'
      or prior_session.is_schedule_exception then occurrence->>'placementAt' end,
    'scheduled_end_at', case when prior_session.is_schedule_exception then occurrence->>'scheduledEndAt' end,
    'session', prior_session.id,
    'statusChange',case when not prior_session.is_schedule_exception and prior_session.status::text is distinct from schedule->>'status'
      then jsonb_build_object('before',prior_session.status,'after',schedule->>'status') end,
    'roomChange',case when not prior_session.is_schedule_exception and prior_session.room is distinct from occurrence->>'room'
      then jsonb_build_object('before',coalesce(prior_session.room,'Unspecified'),'after',coalesce(occurrence->>'room','Unspecified')) end,
    'calendarChange',case when not prior_session.is_schedule_exception and prior_session.calendar_tombstone_until is not null
      then jsonb_build_object('previous_cancellation_until_at',prior_session.calendar_tombstone_until,
        'effect','Clear the calendar cancellation and apply the reviewed Session status.') end,
    'currentStudentAssignments', (select coalesce(jsonb_agg(jsonb_build_object('student',s.id,'assignment',a.id,
      'name',concat_ws(' ',s.first_name,s.last_name),'plannedAbsence',a.planned_absence) order by a.id),'[]')
      from public.sessions_students a join public.students s on s.id=a.student_id where a.session_id=prior_session.id),
    'currentStaffAssignments', (select coalesce(jsonb_agg(jsonb_build_object('staff',s.id,'assignment',a.id,
      'name',concat_ws(' ',s.first_name,s.last_name),'role',a.type,'plannedAbsence',a.planned_absence,
      'swappedAssignment',a.swapped_sessions_staff_id,'swapped',a.is_swapped) order by a.id),'[]')
      from public.sessions_staff a join public.staff s on s.id=a.staff_id where a.session_id=prior_session.id),
    'studentAssignments', case when schedule->>'session_type' = 'CLASS' then (
      select coalesce(jsonb_agg(jsonb_build_object('enrolments', a.enrolments, 'student', s.id,
        'name', concat_ws(' ', s.first_name, s.last_name), 'status', s.status,
        'existingAssignment', assigned.id,
        'recordedTrial', attendance.trial,
        'recordedAttendance', attendance.attended,
        'queueLateCharge', assigned.id is null and should_bill.late_charge,
        'billingEffect', case when assigned.id is null and should_bill.late_charge
          then 'Queue a late-enrolment charge eligible for immediate processing'
          when assigned.id is null and should_bill.eligible then 'Eligible for future billing' end,
        'estimatedPriceBasis', case when assigned.id is null and should_bill.eligible then coalesce(
          private.admin_agent_require_late_booking_review(proposed_session.start_at,'/classes/' || existing.id),
          private.admin_agent_future_price_basis(proposed_session,s.id)) end,
        'immediateBillingRoute',case when assigned.id is null and should_bill.late_charge
          then private.admin_agent_due_charge_review(proposed_session,s.id,prior_session.id is null) end
      ) order by s.id), '[]')
      from (select a.student_id,array_agg(a.id order by a.id) enrolments from public.classes_students a
        where a.class_id = existing.id and a.enrolled_at <= (occurrence->>'placementAt')::timestamptz
          and (a.unenrolled_at is null or a.unenrolled_at > (occurrence->>'placementAt')::timestamptz)
        group by a.student_id) a
      join public.students s on s.id = a.student_id
      left join public.sessions_students assigned on assigned.session_id = prior_session.id and assigned.student_id = a.student_id
      cross join lateral (select coalesce(bool_or(atn.was_trial),false) trial,coalesce(bool_or(atn.attended),false) attended
        from public.tutor_logs tl join public.tutor_logs_student_attendance atn on atn.tutor_log_id=tl.id
        where tl.session_id=prior_session.id and atn.student_id=s.id) attendance
      cross join lateral (select public.session_billing_obligation_is_chargeable(proposed_session.status='ACTIVE',
        proposed_session.billing_type,s.status='TRIAL',attendance.trial,attendance.attended,false,null) eligible) eligibility
      cross join lateral (select eligibility.eligible, eligibility.eligible and proposed_session.start_at<=now() late_charge) should_bill
    ) else '[]'::jsonb end,
    'staffAssignments', (
      select coalesce(jsonb_agg(jsonb_build_object('assignment', a.id, 'staff', s.id,
        'name', concat_ws(' ', s.first_name, s.last_name)) order by a.id), '[]')
      from public.classes_staff a join public.staff s on s.id = a.staff_id
      where a.class_id = existing.id and a.assigned_at <= (occurrence->>'placementAt')::timestamptz
        and (a.unassigned_at is null or a.unassigned_at > (occurrence->>'placementAt')::timestamptz)
    )
  ) order by occurrence->>'start_at'), '[]') into roster
    from jsonb_array_elements(occurrences) occurrence
    left join public.sessions prior_session on prior_session.id=(occurrence->>'session')::uuid
    cross join lateral jsonb_populate_record(null::public.sessions, jsonb_build_object(
      'id', coalesce(prior_session.id, reviewed_class_id), 'class_id', reviewed_class_id,
      'start_at', case when prior_session.is_schedule_exception then prior_session.start_at else (occurrence->>'start_at')::timestamptz end,
      'end_at', case when prior_session.is_schedule_exception then prior_session.end_at else (occurrence->>'end_at')::timestamptz end,
      'status', case when prior_session.is_schedule_exception then prior_session.status::text else schedule->>'status' end,
      'subject_id', case when prior_session.is_schedule_exception then prior_session.subject_id else (schedule->>'subject_id')::uuid end,
      'billing_type', case when prior_session.is_schedule_exception and
        (prior_session.start_at at time zone (schedule->>'timezone'))::date not between
          coalesce((schedule->>'effective_from')::date,(schedule->>'start_date')::date) and (schedule->>'end_date')::date
        then prior_session.billing_type else proposed_billing end
    )) proposed_session;

  -- Check both new grants and any already propagated Staff rows. Older
  -- finite intervals may have materialized a Session row outside their end.
  perform private.check_admin_agent_student_visibility(existing.id,array(
    select (reviewed->>'session')::uuid from jsonb_array_elements(roster) reviewed
    where reviewed->>'session' is not null and exists (
      select 1 from jsonb_array_elements(reviewed->'studentAssignments') placement
      where placement->>'existingAssignment' is null
    )
  ));
  if exists (
    select 1 from jsonb_array_elements(occurrences) occurrence
    join public.classes_staff a on a.class_id=existing.id
      and a.assigned_at > now() and a.assigned_at <= (occurrence->>'placementAt')::timestamptz
      and (a.unassigned_at is null or a.unassigned_at > (occurrence->>'placementAt')::timestamptz)
    where not exists (select 1 from public.sessions_staff s where s.session_id=(occurrence->>'session')::uuid
      and s.staff_id=a.staff_id)
  ) then
    raise exception using message = format('This timetable would extend Session access before scheduled Staff coverage starts. Review the Class staffing at /classes/%s.',existing.id), errcode='PT422';
  end if;

  -- A timetable can move a booking by cancelling and recreating its occurrence.
  -- Require enough same-day, same-charge placements to replace each cancelled booking.
  with cancelled as (
    select (booking->>'student')::uuid student,
      private.admin_agent_reviewed_booking_charge(booking->'previousPriceBasis') charge,
      min(booking->>'session')::uuid session, count(*) bookings
    from jsonb_array_elements(cancelled_bookings) booking group by 1,2
  ), replacement_placements as (
    select (placement->>'student')::uuid student, placement->'estimatedPriceBasis' price_basis
    from jsonb_array_elements(roster) occurrence
    cross join lateral jsonb_array_elements(occurrence->'studentAssignments') placement
    where jsonb_typeof(placement->'estimatedPriceBasis')='object'
    union all
    select (effect->>'student')::uuid, effect->'updatedPriceBasis' from jsonb_array_elements(retained_billing) effect
    where effect->'previousEligibility'='false'::jsonb and effect->'updatedEligibility'='true'::jsonb
  ), replacements as (
    select student, private.admin_agent_reviewed_booking_charge(price_basis) charge, count(*) bookings
    from replacement_placements group by 1,2
  )
  select cancelled.session into billed_session_id from cancelled
  left join replacements on replacements.student=cancelled.student and replacements.charge=cancelled.charge
  where cancelled.bookings > coalesce(replacements.bookings,0) order by cancelled.session limit 1;
  if billed_session_id is not null then
    raise exception using message = format('This timetable change can affect the charge or billing day for a booked Session. Review it at /classes/%s.',existing.id), errcode='PT422';
  end if;
  if octet_length(plan::text) + octet_length(roster::text) +
    octet_length(cancellations::text) + octet_length(inactive_cancellations::text) + octet_length(session_type_changes::text) + octet_length(cancelled_bookings::text) +
    octet_length(retained_billing::text) + octet_length(notice_recipients::text) > 28000 then
    raise exception 'Use the Class timetable workflow to review this larger schedule change.' using errcode = 'PT422';
  end if;
  return jsonb_build_object('title', coalesce(existing.short_name, nullif(btrim(schedule->>'cohort_label'), ''), 'Scheduled offering'),
    'href', case when existing.id is not null then '/classes/' || existing.id end,
    'cohort_label', nullif(btrim(schedule->>'cohort_label'),''),
    'subject_id', (schedule->>'subject_id')::uuid,
    'previousSchedule', case when existing.id is not null then jsonb_build_object(
      'cohort_label', existing.cohort_label, 'subject_id', existing.subject_id,
      'start_date', existing.session_start_date, 'end_date', existing.session_end_date,
      'schedule', existing.schedule_rows, 'billingType', existing.billing_type,
      'status', existing.status, 'Class timezone', existing.schedule_timezone) end,
    'schedulePlan', plan, 'scheduledRoster', roster, 'cancelledRoster',cancellations,
    'existingCalendarCancellations',inactive_cancellations, 'sessionTypeChanges', session_type_changes,
    'cancelledBookingCharges',cancelled_bookings,'retainedBilling',retained_billing,
    'classScheduleNotificationRecipients',notice_recipients,
    'notifications',case when jsonb_array_length(notice_recipients) > 0
      then 'Standard in-app and mobile push Class notifications may be sent when the timetable or status changes.' end,
    'futureBilling', 'The schedule preview shows created, retained and protected Sessions. Existing Class billing rules and the selected billing type apply.');
end;
$$;
revoke all on function private.admin_agent_class_schedule_review(text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

-- The native materializer refreshes provenance on exact matches. A protected
-- occurrence keeps its original provenance even when the Agent saves a new plan.
create function private.keep_protected_class_session_provenance()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.start_at <= now() or not public.is_pristine_generated_class_session(old.id) then
    new.schedule_revision_id := old.schedule_revision_id;
    new.schedule_slot_id := old.schedule_slot_id;
    new.schedule_origin := old.schedule_origin;
  end if;
  return new;
end;
$$;
revoke all on function private.keep_protected_class_session_provenance() from public, anon, authenticated, service_role;

create trigger keep_protected_class_session_provenance
before update of schedule_revision_id, schedule_slot_id, schedule_origin on public.sessions
for each row when (current_setting('app.admin_agent_write',true)='true'
  and current_setting('app.class_schedule_apply',true)='true')
execute function private.keep_protected_class_session_provenance();

-- Class staffing reviews depend on the person's other coverage as well as
-- the target Class. Native interval updates already hold their assignment row,
-- so report a retryable conflict if a review or another write has this lock.
create function private.lock_class_staff_conflicts(p_staff uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('class-staff-conflicts:' || p_staff::text, 0)) then
    raise exception 'Class staffing changed concurrently. Reload the Class staffing and try again.' using errcode='PT409';
  end if;
end;
$$;
revoke all on function private.lock_class_staff_conflicts(uuid) from public, anon, authenticated, service_role;

-- Serialize staffing admissions through the Class row before the pair lock
-- used by propagation. Historical finite coverage remains auditable.
create function private.require_class_staff_start_available()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    perform private.lock_class_staff_conflicts(new.staff_id);
    return new;
  end if;
  perform 1 from public.classes where id=new.class_id for update;
  perform private.lock_class_staff_conflicts(new.staff_id);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.class_id::text || ':' || new.staff_id::text, 0));
  if new.unassigned_at is null and exists (
    select 1 from public.classes_staff
    where class_id=new.class_id and staff_id=new.staff_id
      and (unassigned_at is null or unassigned_at>new.assigned_at)
  ) then
    raise exception 'This Class already has overlapping Staff coverage.' using errcode='23505';
  end if;
  return new;
end;
$$;
revoke all on function private.require_class_staff_start_available() from public, anon, authenticated, service_role;

create trigger require_class_staff_start_available
before insert on public.classes_staff for each row
execute function private.require_class_staff_start_available();

create trigger serialize_class_staff_interval_change
before update of assigned_at, unassigned_at on public.classes_staff for each row
when (old.assigned_at is distinct from new.assigned_at or old.unassigned_at is distinct from new.unassigned_at)
execute function private.require_class_staff_start_available();

-- Keep the ordinary live-Session propagation boundary when called by approvals.
CREATE OR REPLACE FUNCTION public.sync_staff_sessions_on_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  sessions_affected INTEGER := 0;
  previous_source TEXT := current_setting('app.sessions_staff_assignment_source', true);
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.class_id::text || ':' || NEW.staff_id::text, 0));
  PERFORM set_config('app.sessions_staff_assignment_source', 'class_staff_sync', true);

  BEGIN
    INSERT INTO public.sessions_staff (id, session_id, staff_id, type, created_by)
    SELECT
      gen_random_uuid(),
      s.id,
      NEW.staff_id,
      'MAIN_TUTOR',
      NEW.assigned_by
    FROM public.sessions s
    WHERE s.class_id = NEW.class_id
      AND s.deleted_at IS NULL
      AND s.calendar_tombstone_until IS NULL
      AND s.start_at >= NEW.assigned_at
      AND (NEW.unassigned_at IS NULL OR s.start_at < NEW.unassigned_at)
    ON CONFLICT (session_id, staff_id) DO NOTHING;

    GET DIAGNOSTICS sessions_affected = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.sessions_staff_assignment_source', COALESCE(previous_source, ''), true);
    RAISE;
  END;

  PERFORM set_config('app.sessions_staff_assignment_source', COALESCE(previous_source, ''), true);
  RAISE NOTICE 'Assigned staff % to % sessions starting from %',
    NEW.staff_id, sessions_affected, NEW.assigned_at;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_staff_sessions_on_unassignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  sessions_affected INTEGER := 0;
  previous_source TEXT := current_setting('app.sessions_staff_assignment_source', true);
BEGIN
  IF OLD.unassigned_at IS NULL AND NEW.unassigned_at IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.class_id::text || ':' || NEW.staff_id::text, 0));
    PERFORM set_config('app.sessions_staff_assignment_source', 'class_staff_sync', true);

    BEGIN
      DELETE FROM public.sessions_staff ss
      USING public.sessions s
      WHERE ss.session_id = s.id
        AND ss.staff_id = NEW.staff_id
        AND s.class_id = NEW.class_id
        AND s.deleted_at IS NULL
        AND s.calendar_tombstone_until IS NULL
        AND s.start_at >= NEW.unassigned_at
        AND ss.is_swapped = FALSE
        AND ss.planned_absence = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM public.classes_staff other
          WHERE other.class_id=NEW.class_id AND other.staff_id=NEW.staff_id AND other.id<>NEW.id
            AND other.assigned_at<=s.start_at AND (other.unassigned_at IS NULL OR other.unassigned_at>s.start_at)
        );

      GET DIAGNOSTICS sessions_affected = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.sessions_staff_assignment_source', COALESCE(previous_source, ''), true);
      RAISE;
    END;

    PERFORM set_config('app.sessions_staff_assignment_source', COALESCE(previous_source, ''), true);
    RAISE NOTICE 'Removed staff % from % sessions starting from %',
      NEW.staff_id, sessions_affected, NEW.unassigned_at;
  END IF;

  RETURN NEW;
END;
$$;

-- Apply today's coverage from the approval instant. Later dates retain
-- their Adelaide midnight boundary, and Session effects are reviewed again.
create function private.admin_agent_class_staff_cutoff(requested_date date)
returns timestamptz language sql stable set search_path = '' as $$
  select case when requested_date=(now() at time zone 'Australia/Adelaide')::date then now()
    else requested_date::timestamp at time zone 'Australia/Adelaide' end;
$$;
revoke all on function private.admin_agent_class_staff_cutoff(date) from public, anon, authenticated, service_role;

create function private.admin_agent_class_staff_review(p_tool text, p_class_id uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  class public.classes;
  person public.staff;
  assigned public.classes_staff;
  requested_date date := (p_properties->>'effective_date')::date;
  today date := (now() at time zone 'Australia/Adelaide')::date;
  effective timestamptz := private.admin_agent_class_staff_cutoff(requested_date);
  removing boolean := p_tool = 'remove_admin_class_staff';
  changes_coverage boolean;
  affected jsonb;
  conflicts jsonb;
  unavailable_days jsonb;
  subject_access jsonb;
  linked_subject boolean;
  subject_name text;
begin
  select * into class from public.classes where id = p_class_id and deleted_at is null for update;
  if not found or (not removing and class.status not in ('ACTIVE','FULL')) then
    raise exception 'The Class is unavailable for a staffing change.' using errcode = 'PT422';
  end if;
  select * into person from public.staff where id = (p_properties->>'staff_id')::uuid and deleted_at is null for share;
  if not found or (not removing and person.status <> 'ACTIVE') then
    raise exception 'The Staff member is unavailable.' using errcode = 'PT422';
  end if;
  if requested_date is null or requested_date < today then
    raise exception 'Choose a current or future Adelaide date.' using errcode = 'PT422';
  end if;
  perform private.lock_class_staff_conflicts(person.id);
  perform 1 from public.classes_staff where class_id=class.id and staff_id=person.id order by id for update;
  select * into assigned from public.classes_staff where class_id = class.id and staff_id = person.id
    and (removing or unassigned_at is null or unassigned_at > effective)
    order by case when removing and requested_date>today and unassigned_at=effective then 0
      when assigned_at<=effective and (unassigned_at is null or unassigned_at>effective) then 1
      when removing and requested_date=today and unassigned_at<=effective
        and (unassigned_at at time zone 'Australia/Adelaide')::date=today then 2
      when assigned_at>effective then 3 else 4 end,
      case when assigned_at>effective then assigned_at end, assigned_at desc limit 1 for update;
  if not removing and assigned.assigned_at > effective then
    raise exception 'An existing Class Staff assignment overlaps this start. Review the start date in the Class workflow.' using errcode='PT422';
  end if;
  if not removing and assigned.unassigned_at is not null then
    raise exception using message = format(
      'Existing coverage ends on %s Adelaide time. Review the overlap with the requested ongoing assignment in Class staffing at /classes/%s.',
      to_char(assigned.unassigned_at at time zone 'Australia/Adelaide', 'FMDD Mon YYYY HH24:MI'), class.id
    ), errcode = 'PT422';
  end if;
  if removing and assigned.id is not null and effective <= assigned.assigned_at then
    raise exception 'The assignment end must follow its start. Review the Class Staff record.' using errcode = 'PT422';
  end if;
  if removing and assigned.unassigned_at is not null and effective is distinct from assigned.unassigned_at
    and not (requested_date=today and assigned.unassigned_at<=effective
      and (assigned.unassigned_at at time zone 'Australia/Adelaide')::date=today) then
    raise exception using message = format(
      'This Staff assignment is scheduled to end on %s Adelaide time. Changing that end is unavailable here. View the assignment at /classes/%s.',
      to_char(assigned.unassigned_at at time zone 'Australia/Adelaide', 'FMDD Mon YYYY HH24:MI'), class.id
    ), errcode='PT422';
  end if;
  changes_coverage := (not removing and assigned.id is null)
    or (removing and assigned.id is not null and assigned.unassigned_at is null);
  if not removing and changes_coverage and requested_date>today then
    raise exception using message=format('Use Class staffing at /classes/%s to review this future assignment and its Tutor access.',class.id),
      errcode='PT422';
  end if;
  if not removing and changes_coverage then
    -- The Staff lock covers changes to assignment intervals. Lock the
    -- candidate timetable rows too, including Classes that do not overlap yet.
    perform 1 from public.classes other
    join public.classes_staff coverage on coverage.class_id=other.id
    where other.id<>class.id and coverage.staff_id=person.id
      and coverage.assigned_at<=effective
      and (coverage.unassigned_at is null or coverage.unassigned_at>effective)
    order by other.id for share of other nowait;
    select jsonb_agg(jsonb_build_object('classId',other.id,
      'class',coalesce(other.short_name,other.long_name,other.cohort_label,'Class')) order by other.id)
    into conflicts
    from public.classes other
    where other.id<>class.id and other.deleted_at is null and private.admin_agent_class_times_overlap(class,other)
      and exists (select 1 from public.classes_staff coverage where coverage.class_id=other.id
        and coverage.staff_id=person.id and coverage.assigned_at<=effective
        and (coverage.unassigned_at is null or coverage.unassigned_at>effective));

    select jsonb_agg((array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'])[weekday+1] order by weekday)
    into unavailable_days
    from (select distinct slot.day_of_week::integer weekday
      from private.admin_agent_class_weekly_rows(class) slot
      where not coalesce(case slot.day_of_week
        when 1 then person.availability_monday when 2 then person.availability_tuesday
        when 3 then person.availability_wednesday when 4 then person.availability_thursday
        when 5 then person.availability_friday
        when 6 then case when slot.start_time<time '12:00' then person.availability_saturday_am else person.availability_saturday_pm end
        when 0 then case when slot.start_time<time '12:00' then person.availability_sunday_am else person.availability_sunday_pm end
      end,false)
    ) unavailable;

    if class.subject_id is not null then
      select name into subject_name from public.subjects where id=class.subject_id for share;
      perform 1 from public.staff_subjects link where link.staff_id=person.id and link.subject_id=class.subject_id for share;
      linked_subject := found;
      subject_access := jsonb_build_object('subjectId',class.subject_id,'subject',subject_name,'effect',
        case when linked_subject then 'Retain the existing Staff Subject link.'
          else 'Add a Staff Subject link that can grant Subject resource and UCAT access. The link remains after Class coverage ends.' end);
    end if;
  end if;
  if not changes_coverage then
    affected := '[]';
  else
    perform 1 from public.sessions s where s.class_id = class.id and s.deleted_at is null and s.calendar_tombstone_until is null and s.start_at >= effective order by id for update;
    if removing and changes_coverage then
      perform 1 from public.tutor_logs tl join public.sessions s on s.id = tl.session_id
        where s.class_id = class.id and s.deleted_at is null and s.calendar_tombstone_until is null and s.start_at >= effective order by tl.id for update of tl;
      perform 1 from public.tutor_logs_staff_attendance a join public.tutor_logs tl on tl.id = a.tutor_log_id
        join public.sessions s on s.id = tl.session_id
        where s.class_id = class.id and s.deleted_at is null and s.calendar_tombstone_until is null and s.start_at >= effective and a.staff_id = person.id order by a.id for share of a;
    end if;
    perform 1 from public.sessions_staff a where a.session_id in
      (select id from public.sessions s where s.class_id = class.id and s.deleted_at is null and s.calendar_tombstone_until is null and s.start_at >= effective) order by id for share;
    if removing and changes_coverage and exists (
      select 1 from public.sessions_staff a join public.sessions s on s.id = a.session_id
      where s.class_id = class.id and s.deleted_at is null and s.calendar_tombstone_until is null and s.start_at >= effective and a.staff_id = person.id
        and not exists (select 1 from public.classes_staff other where other.class_id=class.id and other.staff_id=person.id
          and other.id<>assigned.id and other.assigned_at<=s.start_at
          and (other.unassigned_at is null or other.unassigned_at>s.start_at))
        and (exists (select 1 from public.sessions_staff source where source.swapped_sessions_staff_id = a.id)
          or exists (select 1 from public.tutor_logs tl join public.tutor_logs_staff_attendance att on att.tutor_log_id = tl.id
             where tl.session_id = s.id and att.staff_id = person.id))
    ) then
      raise exception 'A replacement or recorded attendance is protected. Review the affected Session in AdminWeb.' using errcode = 'PT422';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('session', s.id, 'start_at', s.start_at, 'assignment', a.id,
      'role', coalesce(a.type, 'MAIN_TUTOR'), 'otherCoverage', covering.intervals, 'coverage', case
        when removing and a.id is null then 'No existing coverage for this Staff member'
        when removing and (a.is_swapped or a.planned_absence) then 'Protected assignment retained'
        when removing and covering.intervals is not null then 'Coverage retained by another Class assignment'
        when removing and changes_coverage then 'Remove coverage'
        when a.id is not null then 'Existing assignment retained'
        when assigned.id is not null then 'No current Session coverage is added by this request'
        else 'Add main tutor coverage' end) order by s.start_at, s.id), '[]')
      into affected from public.sessions s left join public.sessions_staff a on a.session_id = s.id and a.staff_id = person.id
      left join lateral (select array_agg(other.id order by other.id) intervals from public.classes_staff other
        where removing and other.class_id=class.id and other.staff_id=person.id and other.id<>assigned.id
          and other.assigned_at<=s.start_at and (other.unassigned_at is null or other.unassigned_at>s.start_at)
      ) covering on true
      where s.class_id = class.id and s.deleted_at is null and s.calendar_tombstone_until is null and s.start_at >= effective
        and (removing or assigned.unassigned_at is null or s.start_at < assigned.unassigned_at);
  end if;
  if jsonb_array_length(affected) > 50 then raise exception 'Review this staffing change in the Class workflow.' using errcode = 'PT422'; end if;
  return jsonb_build_object('title',coalesce(class.short_name,class.long_name,'Class'),'href','/classes/' || class.id,
    'staff',concat_ws(' ',person.first_name,person.last_name),'currentAssignment',assigned.id,'assigned_at',assigned.assigned_at,'unassigned_at',assigned.unassigned_at,
    'alreadyCurrent', not changes_coverage,
    'effectiveTiming',case when changes_coverage and requested_date=today then 'Effective when approved today' end,
    'notifications',case when changes_coverage
      then 'Normal in-app and mobile push assignment notifications may be sent to this Staff member.' end,
    'affectedSessions',affected,'staffingConflicts',conflicts,'unavailableDays',unavailable_days,'subjectAccess',subject_access);
end;
$$;
revoke all on function private.admin_agent_class_staff_review(text,uuid,jsonb) from public, anon, authenticated, service_role;

-- Resolve the same Session billing snapshot during review and ordinary writes.
create function public.resolve_session_billing_type(p_type public.session_type, p_class_id uuid, p_start_at timestamptz)
returns public.billing_type language plpgsql stable security invoker set search_path = '' as $$
DECLARE
  v_class_billing_type public.billing_type;
  v_class_default_billing_type public.billing_type;
  v_schedule_timezone TEXT;
  v_session_date DATE;
BEGIN
  IF p_type IN ('HOMEWORK_HELP','ADMIN_MEETING') THEN
    RETURN NULL;
  END IF;

  IF p_class_id IS NOT NULL THEN
    SELECT class.billing_type, class.schedule_timezone
    INTO v_class_default_billing_type, v_schedule_timezone
    FROM public.classes class
    WHERE class.id = p_class_id;

    IF p_start_at IS NOT NULL THEN
      v_session_date := (
        p_start_at AT TIME ZONE COALESCE(v_schedule_timezone, 'Australia/Adelaide')
      )::DATE;

      SELECT revision.billing_type
      INTO v_class_billing_type
      FROM public.class_schedule_revisions revision
      WHERE revision.class_id = p_class_id
        AND revision.superseded_at IS NULL
        AND v_session_date BETWEEN revision.effective_from AND revision.effective_to
      ORDER BY revision.effective_from DESC, revision.created_at DESC
      LIMIT 1;
    END IF;

    RETURN COALESCE(
      v_class_billing_type,
      v_class_default_billing_type,
      'CLASS'::public.billing_type
    );
  ELSE
    RETURN CASE p_type
      WHEN 'CLASS'::public.session_type THEN 'CLASS'::public.billing_type
      WHEN 'DRAFTING'::public.session_type THEN 'DRAFTING'::public.billing_type
      WHEN 'EXAM_COURSE'::public.session_type THEN 'EXAM_COURSE'::public.billing_type
      ELSE NULL
    END;
  END IF;

END;
$$;
revoke all on function public.resolve_session_billing_type(public.session_type,uuid,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.resolve_session_billing_type(public.session_type,uuid,timestamptz) to authenticated, service_role;

create or replace function public.set_session_billing_type()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.billing_type := public.resolve_session_billing_type(new.type, new.class_id, new.start_at);
  return new;
end;
$$;

create function private.admin_agent_session_review(p_tool text, p_session_id uuid, p_properties jsonb, p_lock boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  session public.sessions;
  class public.classes;
  student public.students;
  person public.staff;
  student_assignment public.sessions_students;
  staff_assignment public.sessions_staff;
  review jsonb;
  roster jsonb;
  patch jsonb := p_properties->'session';
  desired public.sessions;
  billing_type public.billing_type;
  student_was_trial boolean;
  recorded_student_trial boolean;
  recorded_student_attendance boolean;
  eligible_booking boolean;
  has_tutor_log boolean := false;
  timing_changed boolean;
  price_inputs_changed boolean;
  participant uuid;
  changing boolean := p_tool = 'change_admin_session';
  adding boolean := p_tool like 'add_%';
  proposed_session boolean := p_tool in ('create_admin_session','change_admin_session');
begin
  if p_lock and proposed_session then
    begin
      lock table public.sessions in exclusive mode nowait;
    exception when lock_not_available then
      raise exception 'Session timings are changing. Review the current Session again.' using errcode='PT409';
    end;
  end if;
  if p_session_id is not null then
    select * into session from public.sessions where id = p_session_id and status = 'ACTIVE' and
      deleted_at is null and calendar_tombstone_until is null for update;
    if not found then raise exception 'The Session is inactive, cancelled or unavailable.' using errcode = 'PT422'; end if;
    perform 1 from public.tutor_logs tl where tl.session_id = session.id order by id for update;
    has_tutor_log := found;
  end if;
  if proposed_session then
    if jsonb_typeof(patch) is distinct from 'object' or patch = '{}' or exists (
      select 1 from jsonb_object_keys(patch) key where key not in ('type','start_at','end_at','subject_id','class_id','billing_type')
    ) then raise exception 'Review the supported Session fields.' using errcode = 'PT422'; end if;
    if changing and jsonb_typeof(p_properties->'send_automated_texts') is distinct from 'boolean' then
      raise exception 'Choose whether normal schedule-change texts may be sent.' using errcode = 'PT422';
    end if;
    desired := jsonb_populate_record(session, patch);
    if desired.start_at is null or desired.end_at is null or not isfinite(desired.start_at) or not isfinite(desired.end_at)
      or desired.end_at <= desired.start_at
      or desired.type is null or (desired.type not in ('CLASS','HOMEWORK_HELP','DRAFTING','EXAM_COURSE','ADMIN_MEETING')
        and not (changing and desired.type in ('TRIAL_SESSION','SUBSIDY_INTERVIEW','CHECK_IN') and desired.type = session.type))
      or (desired.type in ('CLASS','HOMEWORK_HELP') and desired.class_id is null)
      or (desired.type = 'DRAFTING' and desired.subject_id is null)
      or (desired.type = 'HOMEWORK_HELP' and (desired.subject_id is not null or desired.billing_type is not null)) then
      raise exception 'Check the Session type, Class, timing, subject and billing. Use the specialised AdminWeb flow if applicable.' using errcode = 'PT422';
    end if;
    if desired.type='ADMIN_MEETING' and (desired.class_id is not null or desired.subject_id is not null
      or (patch ? 'billing_type' and desired.billing_type is not null)) then
      raise exception 'An Admin Meeting is Staff-only and has no Class, Subject or billing type. Use the existing Admin Meeting workflow.' using errcode='PT422';
    end if;
    if desired.class_id is not null then
      select * into class from public.classes where id = desired.class_id and deleted_at is null and status in ('ACTIVE','FULL') for share;
      if not found or (desired.type in ('CLASS','HOMEWORK_HELP') and class.session_type is distinct from desired.type) then
        raise exception 'The Class is ineligible for this Session.' using errcode='PT422';
      end if;
      if desired.type <> 'HOMEWORK_HELP' then
        desired.subject_id := coalesce(desired.subject_id,class.subject_id);
        if desired.subject_id is null or (desired.type='CLASS' and desired.subject_id is distinct from class.subject_id) then
          raise exception 'Choose an eligible Subject for this Class attachment.' using errcode='PT422';
        end if;
      end if;
    end if;
    if desired.subject_id is not null then
      perform 1 from public.subjects where id=desired.subject_id and deleted_at is null for share;
      if not found then
        raise exception 'The Session Subject is unavailable. Review it in Subjects.' using errcode='PT422';
      end if;
    end if;
    if exists (
      select 1 from public.sessions s where s.id is distinct from p_session_id
        and s.status='ACTIVE' and s.class_id is not distinct from desired.class_id
        and s.start_at=desired.start_at and s.end_at=desired.end_at
        and (desired.class_id is not null or (s.calendar_tombstone_until is null and s.deleted_at is null
          and s.type=desired.type and s.subject_id is not distinct from desired.subject_id))
    ) then raise exception 'A matching Session already exists.' using errcode = 'PT422'; end if;
    if desired.class_id is not null and exists (
      select 1 from public.sessions s where s.id is distinct from p_session_id
        and s.class_id=desired.class_id and s.status='ACTIVE'
        and s.deleted_at is null and s.calendar_tombstone_until is null
        and s.start_at<desired.end_at and s.end_at>desired.start_at
    ) then
      raise exception using message=format('This Session overlaps another Session in the Class. Review the timetable at /classes/%s.',desired.class_id),
        errcode='PT422';
    end if;
    if changing then
      perform 1 from public.sessions_students a where a.session_id=session.id order by a.id for update;
      perform private.admin_agent_require_no_invoice_reservation(a.id)
        from public.sessions_students a where a.session_id=session.id order by a.id;
    end if;
    if changing and (exists(select 1 from public.tutor_logs tl where tl.session_id = session.id)
      or exists(select 1 from public.invoice_items i where i.session_id = session.id)
      or exists(select 1 from public.sessions_students a where a.session_id = session.id and
        (a.planned_absence or a.is_rescheduled or exists (select 1 from public.session_billing_adjustments adj where adj.sessions_students_id = a.id)
         or exists (select 1 from public.sessions_students source where source.rescheduled_sessions_students_id = a.id)))
      or exists(select 1 from public.sessions_staff a where a.session_id = session.id and
         (a.is_swapped or a.planned_absence or exists (select 1 from public.sessions_staff source where source.swapped_sessions_staff_id = a.id)))) then
      raise exception using message = format('This Session has protected history. Use Session Details at /sessions/%s to review the change.', session.id), errcode = 'PT422';
    end if;
    billing_type := public.resolve_session_billing_type(desired.type, desired.class_id, desired.start_at);
    if patch ? 'billing_type' and desired.billing_type is distinct from billing_type then
      raise exception using message = format('The Session billing is derived as %s by the existing Session rules. Review that value.',
        coalesce(billing_type::text, 'non-billable')), errcode = 'PT422';
    end if;
    timing_changed := (session.start_at,session.end_at) is distinct from (desired.start_at,desired.end_at);
    if changing and timing_changed and (p_properties->>'send_automated_texts')::boolean
      and (session.type in ('TRIAL_SESSION','SUBSIDY_INTERVIEW') or desired.type in ('TRIAL_SESSION','SUBSIDY_INTERVIEW')) then
      raise exception using message = format('Review automated confirmation recipients in Session Details at /sessions/%s, or choose to skip schedule-change texts.', session.id), errcode = 'PT422';
    end if;
    price_inputs_changed := timing_changed or
      (session.class_id,session.subject_id,session.billing_type) is distinct from (desired.class_id,desired.subject_id,billing_type);
    desired.billing_type := billing_type;
    if changing then
      perform 1 from public.sessions_students a where a.session_id = session.id order by a.id for share;
      perform 1 from public.sessions_staff a where a.session_id = session.id order by a.id for share;
      perform 1 from public.sessions_parents a where a.session_id = session.id order by a.id for share;
      select jsonb_build_object(
        'students', (select coalesce(jsonb_agg(jsonb_build_object('student', s.id, 'assignment', a.id,
          'name', concat_ws(' ',s.first_name,s.last_name),
          'trial', a.was_trial,
          'previousPriceBasis', case when price_inputs_changed and not a.was_trial
            then private.admin_agent_future_price_basis(session,s.id) end,
          'updatedPriceBasis', case when price_inputs_changed and not a.was_trial
            then private.admin_agent_future_price_basis(desired,s.id) end
        ) order by a.id), '[]') from public.sessions_students a join public.students s on s.id=a.student_id
          where a.session_id=session.id),
        'parents', (select coalesce(jsonb_agg(jsonb_build_object('parent', p.id,
          'name',concat_ws(' ',p.first_name,p.last_name)) order by p.id),'[]')
          from public.sessions_parents a join public.parents p on p.id=a.parent_id where a.session_id=session.id),
        'staff', (select coalesce(jsonb_agg(jsonb_build_object('staff', s.id, 'assignment',a.id,
          'name',concat_ws(' ',s.first_name,s.last_name),'role',a.type) order by a.id),'[]')
          from public.sessions_staff a join public.staff s on s.id=a.staff_id where a.session_id=session.id)
      ) into roster;
    end if;
    if changing and desired.type='ADMIN_MEETING' and desired.type<>session.type
      and (jsonb_array_length(roster->'students')>0 or jsonb_array_length(roster->'parents')>0) then
      raise exception using message = format('An Admin Meeting cannot retain Student or Parent bookings. Review those bookings in Session Details at /sessions/%s.',session.id), errcode='PT422';
    end if;
    if changing and session.type is distinct from desired.type and (session.type='CHECK_IN' or desired.type='CHECK_IN')
      and jsonb_array_length(roster->'staff')>0 then
      raise exception using message = format('The staffing roles depend on the Session type. Review them in Session Details at /sessions/%s.',session.id),
        errcode='PT422';
    end if;
    if exists (
      select 1 from jsonb_array_elements(roster->'students') booking
      where (jsonb_typeof(booking->'previousPriceBasis')='object'
        or jsonb_typeof(booking->'updatedPriceBasis')='object')
        and private.admin_agent_reviewed_booking_charge(booking->'previousPriceBasis') is distinct from
            private.admin_agent_reviewed_booking_charge(booking->'updatedPriceBasis')
    ) then
      raise exception using message = format('This change can affect the charge or billing day for a booked Session. Review it in AdminWeb at /sessions/%s.',session.id), errcode='PT422';
    end if;
    if octet_length(roster::text) > 28000 then
      raise exception using message = format('Use Session Details at /sessions/%s to review this larger roster and billing change.', session.id), errcode = 'PT422';
    end if;
    return jsonb_build_object('title',coalesce(session.short_name,class.short_name,initcap(replace(desired.type::text,'_',' '))),
      'href',case when session.id is not null then '/sessions/' || session.id end,
      'currentBookings',roster,'sessionVersion',session.updated_at,
      'previousSession',case when changing then jsonb_build_object('type',session.type,'start_at',session.start_at,'end_at',session.end_at,
        'class_id',session.class_id,'subject_id',session.subject_id,'billing_type',session.billing_type) end,
      'billing_type',coalesce(billing_type::text, 'Non-billable'),'subject_id',desired.subject_id,
      'notifications', case when changing and timing_changed then 'Normal in-app and mobile push schedule notifications may be sent for the reviewed Session roster.' end,
      'automatedTexts',case when changing and timing_changed and (p_properties->>'send_automated_texts')::boolean
        then 'Existing schedule-change texts may be sent for the reviewed Session roster.'
        when changing and timing_changed then 'Skip schedule-change texts for this edit.' end,
      'futureBilling',case when billing_type is not null then 'Eligible Student assignments can be billed under this Session rule.'
        else 'The reviewed Session is non-billable.' end);
  end if;

  if has_tutor_log then
    raise exception using message = format('This Session has a Tutor Log. Review its roster in Session Details at /sessions/%s.', session.id), errcode = 'PT422';
  end if;
  participant := (p_properties->>'person_id')::uuid;
  if p_tool in ('add_admin_session_student','remove_admin_session_student') then
    if adding and session.type='ADMIN_MEETING' then
      raise exception using message = format('This Admin Meeting is Staff-only. Review its roster in Session Details at /sessions/%s.', session.id), errcode = 'PT422';
    end if;
    if adding and session.type in ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW') then
      raise exception using message = format('Use the specialised booking workflow in AdminWeb at /sessions/%s to review its confirmation texts.', session.id), errcode = 'PT422';
    end if;
    select * into student from public.students where id = participant and deleted_at is null for share;
    if not found or (adding and not coalesce(student.status in ('ACTIVE','TRIAL'), false)) then
      raise exception 'The Student is ineligible for this Session.' using errcode = 'PT422';
    end if;
    select * into student_assignment from public.sessions_students where session_id = session.id and student_id = participant for update;
    if not adding and student_assignment.id is not null then
      perform 1 from public.classes_students e
      where e.class_id=session.class_id and e.student_id=participant
        and (session.start_at is null or e.enrolled_at<=session.start_at)
        and (e.unenrolled_at is null or e.unenrolled_at > session.start_at)
      order by e.id for share;
      if found then
        raise exception using message = format('This Student is on the Class roster. Review enrolment at /classes/%s.', session.class_id), errcode = 'PT422';
      end if;
      perform private.admin_agent_require_no_invoice_reservation(student_assignment.id);
    end if;
    student_was_trial := coalesce(student_assignment.was_trial, student.status = 'TRIAL');
    perform 1 from public.tutor_logs tl join public.tutor_logs_student_attendance a on a.tutor_log_id=tl.id
      where tl.session_id=session.id and a.student_id=participant order by a.id for share of a;
    select coalesce(bool_or(a.was_trial),false),coalesce(bool_or(a.attended),false)
      into recorded_student_trial,recorded_student_attendance from public.tutor_logs tl
      join public.tutor_logs_student_attendance a on a.tutor_log_id=tl.id
      where tl.session_id=session.id and a.student_id=participant;
    if adding and student_assignment.id is null then
      perform private.check_admin_agent_student_visibility(session.class_id,array[session.id]);
    end if;
    eligible_booking := case when student_assignment.id is not null then public.session_student_is_chargeable(student_assignment.id)
      else public.session_billing_obligation_is_chargeable(true,session.billing_type,student_was_trial,
        recorded_student_trial,recorded_student_attendance,false,null) end;
    if adding and student_assignment.id is null and eligible_booking then
      perform private.admin_agent_require_late_booking_review(session.start_at,'/sessions/' || session.id);
    end if;
    if not adding and student_assignment.id is not null and (
      student_assignment.planned_absence or student_assignment.is_rescheduled or student_assignment.is_credited
      or exists (select 1 from public.sessions_students source where source.rescheduled_sessions_students_id = student_assignment.id)
      or exists (select 1 from public.invoice_items i where i.sessions_students_id = student_assignment.id)
      or exists (select 1 from public.session_billing_adjustments adj where adj.sessions_students_id = student_assignment.id)
      or exists (select 1 from public.tutor_logs tl join public.tutor_logs_student_attendance a on a.tutor_log_id = tl.id
        where tl.session_id = session.id and a.student_id = participant)
    ) then raise exception using message = format('Use Session Details at /sessions/%s for this protected assignment.', session.id), errcode = 'PT422'; end if;
    review := jsonb_build_object('student',concat_ws(' ',student.first_name,student.last_name), 'assignment',student_assignment.id,
      'alreadyCurrent', (student_assignment.id is not null) = adding,
      'studentStatus',student.status,
      'recordedTrial',recorded_student_trial,'recordedAttendance',recorded_student_attendance,
      'futureBilling',case when not adding and student_assignment.id is null then 'No Session assignment to remove.'
        when not eligible_booking then 'This assignment is ineligible for billing.'
        when adding and student_assignment.id is null and session.start_at <= now() then 'Queue the late-enrolment charge now.'
        when adding then 'The assignment is eligible for future billing, subject to normal attendance and pricing.'
        else 'Remove future billing eligibility for this unprotected assignment.' end,
      'futurePriceBasis',case when adding and student_assignment.id is null and eligible_booking
        then private.admin_agent_future_price_basis(session,student.id) end,
      'immediateBillingRoute',case when adding and student_assignment.id is null and eligible_booking and session.start_at<=now()
        then private.admin_agent_due_charge_review(session,student.id) end,
      'removedPriceBasis',case when not adding and student_assignment.id is not null and eligible_booking
        then private.admin_agent_future_price_basis(session,student.id) end);
  else
    select * into person from public.staff where id = participant and deleted_at is null for share;
    if not found or (adding and person.status <> 'ACTIVE') then
      raise exception 'The Staff member is ineligible for this Session.' using errcode = 'PT422';
    end if;
    if adding and (
      (session.type='CHECK_IN' and coalesce(p_properties->>'role','') not in ('CHECK_IN_HOST','CHECK_IN_RECEIVER'))
      or (session.type<>'CHECK_IN' and coalesce(p_properties->>'role','') not in ('MAIN_TUTOR','SECONDARY_TUTOR','TRIAL_TUTOR'))
    ) then
      raise exception using message = format('Choose a Staff role for this Session type in Session Details at /sessions/%s.',session.id), errcode='PT422';
    end if;
    select * into staff_assignment from public.sessions_staff where session_id = session.id and staff_id = participant for update;
    if not adding and staff_assignment.id is not null and (
      staff_assignment.planned_absence or staff_assignment.is_swapped
      or exists (select 1 from public.sessions_staff source where source.swapped_sessions_staff_id = staff_assignment.id)
      or exists (select 1 from public.tutor_logs tl join public.tutor_logs_staff_attendance a on a.tutor_log_id = tl.id
        where tl.session_id = session.id and a.staff_id = participant)
    ) then raise exception using message = format('Use Staff in Session Details at /sessions/%s for this protected assignment.', session.id), errcode = 'PT422'; end if;
    if not adding then
      perform 1 from public.sessions_staff a where a.session_id=session.id and a.staff_id<>participant
        order by a.id for share;
      select coalesce(jsonb_agg(jsonb_build_object('assignment',a.id,'name',concat_ws(' ',s.first_name,s.last_name),
        'role',a.type,'plannedAbsence',a.planned_absence) order by a.id),'[]') into roster
      from public.sessions_staff a join public.staff s on s.id=a.staff_id
      where a.session_id=session.id and a.staff_id<>participant;
    end if;
    review := jsonb_build_object('staff',concat_ws(' ',person.first_name,person.last_name), 'assignment',staff_assignment.id,
      'existingRole',staff_assignment.type,'alreadyCurrent',(staff_assignment.id is not null) = adding,
      'remainingStaffCoverage',roster,
      'notifications',case when (staff_assignment.id is not null) <> adding
        then 'Normal in-app and mobile push assignment notifications may be sent to this Staff member.' end,
      'coverage',case when adding then 'Add this Staff member when no assignment exists.' else 'Remove only this Staff assignment.' end);
  end if;
  return review || jsonb_build_object('title',coalesce(session.short_name,initcap(replace(session.type::text,'_',' '))),
    'href','/sessions/' || session.id,'start_at',session.start_at,'end_at',session.end_at,'sessionVersion',session.updated_at);
end;
$$;
revoke all on function private.admin_agent_session_review(text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create function private.apply_admin_agent_schedule_or_roster(
  p_request uuid, p_tool text, p_target uuid, p_properties jsonb, p_review jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := admin_operations.assert_actor();
  record_id uuid := coalesce(p_target,p_request);
  result jsonb;
  summary text;
  billing_status text;
  assignment_id uuid;
  adjustment_ids uuid[] := '{}';
  route text := '/sessions/';
  participant uuid := (p_properties->>'person_id')::uuid;
  effective_at timestamptz := private.admin_agent_class_staff_cutoff((p_properties->>'effective_date')::date);
  patch jsonb := p_properties->'session';
  session public.sessions;
  booking_count bigint;
  eligible_booking_count bigint;
begin
  case p_tool
    when 'create_admin_class', 'change_admin_class' then
      route := '/classes/';
      record_id := coalesce(p_target, (p_properties#>>'{schedule,class_id}')::uuid);
      result := public.apply_class_schedule(p_properties->'schedule' || jsonb_build_object('class_id', record_id),
        p_review#>>'{schedulePlan,proposal_hash}');
      result := jsonb_set(result, '{conflicts}', p_review#>'{schedulePlan,conflicts}');
      adjustment_ids := array(
        select distinct billing.id
        from jsonb_array_elements(p_review->'scheduledRoster') occurrence
        cross join lateral jsonb_array_elements(occurrence->'studentAssignments') placement
        join public.sessions s on s.class_id=record_id and (
          s.id=(occurrence->>'session')::uuid or ((occurrence->>'session') is null and (s.start_at,s.end_at) =
            ((occurrence->>'actual_start_at')::timestamptz,(occurrence->>'actual_end_at')::timestamptz))
        )
        join public.sessions_students a on a.session_id=s.id and a.student_id=(placement->>'student')::uuid
        join public.session_billing_adjustments billing on billing.sessions_students_id=a.id and billing.reason_category='late_enrolment'
        where placement->'queueLateCharge' = 'true'::jsonb order by billing.id
      );
      if cardinality(adjustment_ids)=0 then
        billing_status := 'Saved. The reviewed Class timetable billing effects were applied. Zero invoice adjustments.';
      end if;
    when 'add_admin_class_staff', 'remove_admin_class_staff' then
      route := '/classes/';
      if p_review->'alreadyCurrent' = 'true'::jsonb then
        summary := 'The Class staffing already matches the requested action.';
      elsif p_tool = 'add_admin_class_staff' then
        insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
          values(p_request,p_target,(p_properties->>'staff_id')::uuid,effective_at,actor) returning id into assignment_id;
      else
        update public.classes_staff set unassigned_at = effective_at, unassigned_by = actor
          where id = (p_review->>'currentAssignment')::uuid returning id into assignment_id;
      end if;
    when 'create_admin_session', 'change_admin_session' then
      select * into session from public.sessions where id = p_target;
      session := jsonb_populate_record(session, patch);
      if p_tool = 'create_admin_session' then
        insert into public.sessions(id,type,start_at,end_at,subject_id,class_id,billing_type,status)
          values(p_request,session.type,session.start_at,session.end_at,session.subject_id,session.class_id,session.billing_type,'ACTIVE');
      elsif not (p_properties->>'send_automated_texts')::boolean then
        perform public.edit_session_without_automated_texts(p_target,session.type,session.start_at,session.end_at,session.subject_id,session.class_id);
      else
        update public.sessions set type = session.type,start_at = session.start_at, end_at = session.end_at,
          subject_id = session.subject_id,class_id = session.class_id,billing_type = session.billing_type where id = p_target;
      end if;
      if p_tool = 'change_admin_session' then
        select count(*),count(*) filter (where public.session_student_is_chargeable(a.id))
        into booking_count,eligible_booking_count
        from public.sessions_students a where a.session_id=p_target;
        if booking_count>0 then
          adjustment_ids := array(select billing.id from public.session_billing_adjustments billing
            join public.sessions_students a on a.id=billing.sessions_students_id
            where a.session_id=p_target order by billing.id);
          if cardinality(adjustment_ids)=0 then
            billing_status := format('Saved. %s of %s Student bookings are eligible under current billing rules. Zero invoice adjustments.',
              eligible_booking_count,booking_count);
          end if;
        end if;
      end if;
    when 'add_admin_session_student', 'remove_admin_session_student', 'add_admin_session_staff', 'remove_admin_session_staff' then
      if p_review->'alreadyCurrent' = 'true'::jsonb then
        summary := 'The Session already has the requested assignment state.';
        if p_tool in ('add_admin_session_student','remove_admin_session_student') then
          billing_status := 'The Session already has the requested assignment state. Zero new billing adjustments.';
        end if;
        if p_tool = 'add_admin_session_staff' and p_review->>'existingRole' is distinct from p_properties->>'role' then
          summary := 'The Staff member already has an assignment with a different role. Review it in Session Details.';
        end if;
      elsif p_tool = 'add_admin_session_student' then
        insert into public.sessions_students(id,session_id,student_id,created_by)
          values(p_request,p_target,participant,actor) returning id into assignment_id;
        adjustment_ids := array(select id from public.session_billing_adjustments
          where sessions_students_id = assignment_id and reason_category = 'late_enrolment' order by id);
        if cardinality(adjustment_ids)=0 then
          select case when not public.session_student_is_chargeable(assignment_id) then
            'Saved. This assignment is ineligible for current billing.'
            when s.start_at>now() then 'Saved. This assignment is eligible for future billing.'
            else 'Saved. This assignment is eligible for billing. Zero adjustments are queued for this action.'
            end into billing_status from public.sessions s where s.id=p_target;
        end if;
      elsif p_tool = 'remove_admin_session_student' then
        delete from public.sessions_students where id = (p_review->>'assignment')::uuid returning id into assignment_id;
        billing_status := case when jsonb_typeof(p_review->'removedPriceBasis')='object'
          then 'Saved. Removed the Student assignment and its future billing eligibility. Zero invoice adjustments.'
          else 'Saved. Removed the Student assignment. Zero invoice adjustments.' end;
      elsif p_tool = 'add_admin_session_staff' then
        insert into public.sessions_staff(id,session_id,staff_id,type,created_by)
          values(p_request,p_target,participant,p_properties->>'role',actor) returning id into assignment_id;
      else
        delete from public.sessions_staff where id = (p_review->>'assignment')::uuid returning id into assignment_id;
      end if;
    else
      raise exception 'Unknown schedule or roster operation' using errcode='22023';
  end case;
  return jsonb_build_object('record',jsonb_build_object('id', record_id), 'href', route || record_id,
    'operationalResult', result, 'assignment', assignment_id, 'summary', summary,
    'billing', billing_status, 'billingAdjustmentIds', adjustment_ids);
end;
$$;
revoke all on function private.apply_admin_agent_schedule_or_roster(uuid,text,uuid,jsonb,jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_write_review(p_tool text, p_target uuid, p_properties jsonb, p_lock boolean)
returns jsonb language plpgsql set search_path = '' as $$
begin
  -- Lock pricing before review and apply, including rates that are absent at
  -- the reviewed date. A concurrent configuration writer requires a fresh proposal.
  if p_lock and p_tool in ('create_admin_class','change_admin_class','change_admin_session',
    'add_admin_session_student','remove_admin_session_student','enrol_admin_student','unenrol_admin_student','log_admin_student_absence') then
    lock table public.billing_pricing, public.billing_pricing_overrides, public.student_subsidies in share mode nowait;
  end if;
  return case
    when p_tool in ('create_admin_database','change_admin_database','create_admin_workbook','change_admin_workbook')
      then private.admin_agent_files_review(p_tool, p_target, p_properties, p_lock)
    when p_tool in ('enrol_admin_student', 'unenrol_admin_student')
      then private.admin_agent_enrolment_review(p_tool, p_target, p_properties)
    when p_tool = 'log_admin_staff_absence' then private.admin_agent_staff_absence_review(p_target, p_properties)
    when p_tool = 'log_admin_student_absence' then private.admin_agent_student_absence_review(p_target, p_properties)
    when private.admin_agent_profile_table(p_tool) is not null
      then private.admin_agent_profile_review(p_tool, p_target, p_properties, p_lock)
    when p_tool in ('link_admin_parent','unlink_admin_parent')
      then private.admin_agent_parent_relationship_review(p_tool, p_target, p_properties)
    when p_tool in ('create_admin_class','change_admin_class')
      then private.admin_agent_class_schedule_review(p_tool, p_target, p_properties, p_lock)
    when p_tool in ('add_admin_class_staff','remove_admin_class_staff')
      then private.admin_agent_class_staff_review(p_tool, p_target, p_properties)
    when p_tool in ('create_admin_session','change_admin_session','add_admin_session_student','remove_admin_session_student',
      'add_admin_session_staff','remove_admin_session_staff')
      then private.admin_agent_session_review(p_tool, p_target, p_properties, p_lock)
  end;
end;
$$;

revoke all on function private.admin_agent_write_review(text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create function private.apply_admin_agent_write_operation(
  p_id uuid, p_tool text, p_target uuid, p_revision bigint, p_properties jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  review jsonb;
  result jsonb;
begin
  select domain_review into review from public.admin_agent_write_proposals where id=p_id;
  result := case
    when p_tool in ('create_admin_database','change_admin_database','create_admin_workbook','change_admin_workbook')
      then private.apply_admin_agent_files(p_id, p_tool, p_target, p_properties)
    when p_tool in ('enrol_admin_student','unenrol_admin_student','log_admin_student_absence','log_admin_staff_absence')
      then private.apply_admin_agent_attendance(p_tool, p_target, p_properties, review)
    when private.admin_agent_profile_table(p_tool) is not null
      then private.apply_admin_agent_profile(p_id, p_tool, p_target, p_properties,review)
    when p_tool in ('link_admin_parent','unlink_admin_parent')
      then private.apply_admin_agent_parent_relationship(p_tool, p_target, p_properties)
    when p_tool in ('create_admin_class','change_admin_class','add_admin_class_staff','remove_admin_class_staff',
      'create_admin_session','change_admin_session','add_admin_session_student','remove_admin_session_student',
      'add_admin_session_staff','remove_admin_session_staff')
      then private.apply_admin_agent_schedule_or_roster(p_id,p_tool,p_target,p_properties,review)
    else public.admin_work_item_change(regexp_replace(p_tool,'^(create|change)_admin_',''), p_target,
      p_revision, 'agent-approval:' || p_id::text, p_properties)
  end;
  perform private.bind_admin_agent_billing(p_id,review,result);
  return result;
end;
$$;

revoke all on function private.apply_admin_agent_write_operation(uuid,text,uuid,bigint,jsonb) from public, anon, authenticated, service_role;


-- Ordinary Start now uses the database clock and native propagation trigger.
create function public.assign_admin_class_staff_now(p_class uuid, p_staff uuid)
returns public.classes_staff
language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := public.current_staff_id();
  starts timestamptz := now();
  coverage public.classes_staff;
  target_class public.classes;
begin
  if actor is null or not (select public.is_adminstaff_active())
    or nullif((select auth.jwt())->>'client_id','') is not null then
    raise exception 'Active AdminWeb Staff required.' using errcode='42501';
  end if;
  select * into target_class from public.classes where id=p_class for update;
  if not found then raise exception 'Class not found.' using errcode='PT404'; end if;
  if target_class.deleted_at is not null or target_class.status is null or target_class.status not in ('ACTIVE','FULL') then
    raise exception 'The Class is unavailable for a staffing change.' using errcode='PT422';
  end if;
  perform 1 from public.staff where id=p_staff and status='ACTIVE' and deleted_at is null for share;
  if not found then raise exception 'The Staff member is unavailable.' using errcode='PT422'; end if;
  -- Ordinary removal already holds the interval row when its trigger takes
  -- the pair lock. Keep the same order and reread after serializing inserts.
  perform 1 from public.classes_staff where class_id=p_class and staff_id=p_staff order by id for update;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_class::text || ':' || p_staff::text,0));
  select * into coverage from public.classes_staff
  where class_id=p_class and staff_id=p_staff and (unassigned_at is null or unassigned_at>starts)
  order by assigned_at,id limit 1;
  if found then
    if coverage.assigned_at<=starts and coverage.unassigned_at is null then return coverage; end if;
    raise exception 'An existing assignment does not cover the requested start onward. Review it in Class staffing.' using errcode='PT422';
  end if;
  insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
  values (gen_random_uuid(),p_class,p_staff,starts,actor) returning * into coverage;
  return coverage;
end;
$$;
revoke all on function public.assign_admin_class_staff_now(uuid,uuid) from public, anon, service_role;
grant execute on function public.assign_admin_class_staff_now(uuid,uuid) to authenticated;

-- Claim the phone through its unique index. The conflict arm evaluates the
-- current row after any concurrent claimant commits, including a lead link.
create function private.sync_profile_phone_contact(p_kind text, p_id uuid, p_phone text, p_phone_changed boolean)
returns void language plpgsql set search_path = '' as $$
declare
  owner_label text;
  owner_id uuid;
  applied_contact_id uuid;
  agent_write boolean := coalesce(current_setting('app.admin_agent_write',true)='true',false);
  expected_contact_id uuid := nullif(current_setting('app.admin_agent_reviewed_phone_contact',true),'')::uuid;
begin
  -- Native writes hold the profile row first, then reserve the same contact
  -- rows in the order used by Agent approvals.
  perform 1 from public.contacts contact
  where contact.phone_e164=p_phone OR (
    p_phone_changed AND (
      (p_kind='STUDENT' and contact.student_id=p_id)
      OR (p_kind='PARENT' and contact.parent_id=p_id)
      OR (p_kind='STAFF' and contact.staff_id=p_id)
    )
  )
  order by contact.id for no key update;

  if p_phone_changed then
    update public.contacts
    set student_id = case when p_kind = 'STUDENT' then null else student_id end,
        parent_id = case when p_kind = 'PARENT' then null else parent_id end,
        staff_id = case when p_kind = 'STAFF' then null else staff_id end,
        contact_type = case
          when p_kind <> 'STUDENT' and student_id is not null then 'STUDENT'
          when p_kind <> 'PARENT' and parent_id is not null then 'PARENT'
          when p_kind <> 'STAFF' and staff_id is not null then 'STAFF'
          else 'LEAD'
        end
    where (p_kind = 'STUDENT' and student_id = p_id)
      or (p_kind = 'PARENT' and parent_id = p_id)
      or (p_kind = 'STAFF' and staff_id = p_id);
  end if;

  if p_phone is null then return; end if;
  insert into public.contacts (phone_e164, contact_type, student_id, parent_id, staff_id)
  values (p_phone, p_kind, case when p_kind = 'STUDENT' then p_id end,
    case when p_kind = 'PARENT' then p_id end, case when p_kind = 'STAFF' then p_id end)
  on conflict (phone_e164) do update
    set contact_type = excluded.contact_type, student_id = excluded.student_id,
        parent_id = excluded.parent_id, staff_id = excluded.staff_id
  where contacts.retired_at is null
    and (contacts.student_id is null or contacts.student_id = excluded.student_id)
    and (contacts.parent_id is null or contacts.parent_id = excluded.parent_id)
    and (contacts.staff_id is null or contacts.staff_id = excluded.staff_id)
    and (not agent_write or contacts.id=expected_contact_id)
  returning contacts.id into applied_contact_id;
  if found then
    if agent_write and expected_contact_id is not null and applied_contact_id is distinct from expected_contact_id then
      raise exception 'The Messages contact changed. Request a fresh proposal.' using errcode='PT409';
    end if;
    return;
  end if;

  if agent_write then
    raise exception 'The Messages contact changed. Request a fresh proposal.' using errcode = 'PT409';
  end if;
  select case
    when student_id is not null then case when p_kind = 'STUDENT' then 'another student' else 'a student' end
    when staff_id is not null then case when p_kind = 'STAFF' then 'another staff member' else 'a staff member' end
    when parent_id is not null then case when p_kind = 'PARENT' then 'another parent' else 'a parent' end
    end, coalesce(student_id, staff_id, parent_id)
  into owner_label, owner_id from public.contacts where phone_e164 = p_phone;
  if p_kind = 'STUDENT' then
    raise exception 'Phone number [redacted] is already associated with % (ID: [redacted])', owner_label;
  end if;
  raise exception 'Phone number % is already associated with % (ID: %)', p_phone, owner_label, owner_id;
end;
$$;
revoke all on function private.sync_profile_phone_contact(text,uuid,text,boolean) from public, anon, authenticated, service_role;

create or replace function public.sync_student_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null then
    perform private.sync_profile_phone_contact('STUDENT', new.id, new.phone,
      tg_op = 'UPDATE' and old.phone is distinct from new.phone);
  end if;
  return new;
end;
$$;

create or replace function public.sync_parent_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.sync_profile_phone_contact('PARENT', new.id, new.phone,
    tg_op = 'UPDATE' and old.phone is distinct from new.phone);
  return new;
end;
$$;

create or replace function public.sync_staff_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.sync_profile_phone_contact('STAFF', new.id, new.phone_number,
    tg_op = 'UPDATE' and old.phone_number is distinct from new.phone_number);
  return new;
end;
$$;

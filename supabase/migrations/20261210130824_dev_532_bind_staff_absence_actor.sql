-- Direct authenticated calls must resolve the same actor as AdminWeb. Keep the
-- trusted service path for old AdminWeb instances during the migration rollout.
create function private.require_staff_absence_actor(p_staff_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform 1
  from public.staff
  where id = p_staff_id and user_id = (select auth.uid())
    and role = 'ADMINSTAFF' and status = 'ACTIVE'
  for share;
  if not found or nullif((select auth.jwt())->>'client_id', '') is not null then
    raise exception 'Active AdminStaff acting for their own session required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_staff_absence_actor(uuid) from public, anon, authenticated, service_role;

create or replace function public.log_staff_absences(operations jsonb, logged_by_staff_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role') = 'authenticated' then
    perform private.require_staff_absence_actor(logged_by_staff_id);
  end if;
  if jsonb_typeof(operations) = 'array' and exists (
    select 1 from jsonb_array_elements(operations) op
    group by (op->>'original_sessions_staff_id')::uuid having count(*)>1
  ) then
    raise exception 'Select distinct Staff assignments.' using errcode='22023';
  end if;
  return private.run_absence_lifecycle_operation(
    'staff_absence', 'log_staff_absences_rows', operations, logged_by_staff_id
  );
end;
$$;

create or replace function public.undo_staff_absences(operations jsonb, logged_by_staff_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('role') = 'authenticated' then
    perform private.require_staff_absence_actor(logged_by_staff_id);
  end if;
  return private.run_absence_lifecycle_operation(
    'staff_absence', 'undo_staff_absences_rows', operations, logged_by_staff_id
  );
end;
$$;

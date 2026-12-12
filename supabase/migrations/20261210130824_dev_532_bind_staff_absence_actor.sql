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


-- Match the UUID identity used by the row writers, including alternate UUID
-- spellings, and reject retired as well as inactive occurrences before a write.
CREATE OR REPLACE FUNCTION private.run_absence_lifecycle_operation(
  operation_kind text, operation_function text, operations jsonb, actor_id uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $function$
DECLARE
  previous_actor text := current_setting('request.jwt.claim.sub', true);
  previous_operation text := current_setting('app.absence_lifecycle_operation', true);
  result jsonb;
  target_session record;
BEGIN
  IF operation_function IN ('log_staff_absences_rows', 'log_student_absences_rows', 'log_student_absences_self_rows')
     AND jsonb_typeof(operations) = 'array' THEN
    FOR target_session IN
      SELECT session.status, session.calendar_tombstone_until, session.deleted_at
      FROM public.sessions session
      WHERE session.id IN (
        SELECT assignment.session_id
        FROM jsonb_array_elements(operations) operation
        JOIN public.sessions_students assignment
          ON assignment.id = (operation->>'original_sessions_students_id')::uuid
        UNION
        SELECT assignment.session_id
        FROM jsonb_array_elements(operations) operation
        JOIN public.sessions_staff assignment
          ON assignment.id = (operation->>'original_sessions_staff_id')::uuid
        UNION
        SELECT (operation->>'target_session_id')::uuid
        FROM jsonb_array_elements(operations) operation
      )
      ORDER BY session.id FOR SHARE
    LOOP
      IF target_session.status IS DISTINCT FROM 'ACTIVE' OR target_session.calendar_tombstone_until IS NOT NULL
        OR target_session.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('success', false,
          'error', 'Cannot change attendance for an inactive or cancelled session.');
      END IF;
    END LOOP;
  END IF;

  PERFORM set_config('app.absence_lifecycle_operation', operation_kind, true);
  EXECUTE format('SELECT private.%I($1, $2)', operation_function)
    INTO result USING operations, actor_id;
  PERFORM set_config('request.jwt.claim.sub', COALESCE(previous_actor, ''), true);
  PERFORM set_config('app.absence_lifecycle_operation', COALESCE(previous_operation, ''), true);
  RETURN result;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(previous_actor, ''), true);
  PERFORM set_config('app.absence_lifecycle_operation', COALESCE(previous_operation, ''), true);
  RAISE;
END;
$function$;

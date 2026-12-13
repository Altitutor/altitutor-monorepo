-- Give each placement change a revision, including folder removal by foreign key.
alter table public.workspace_files add column move_revision bigint not null default 0;

create function public.advance_workspace_move_revision()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.move_revision := old.move_revision + 1;
  return new;
end;
$$;
revoke all on function public.advance_workspace_move_revision() from public, anon, authenticated;

create trigger advance_workspace_move_revision
before update of folder_id on public.workspace_files
for each row when (old.folder_id is distinct from new.folder_id)
execute function public.advance_workspace_move_revision();

-- Trash and move both lock the file before inspecting or changing its availability.
create function public.move_workspace_file(
  p_id uuid, p_folder_id uuid default null, p_expected_folder_id uuid default null,
  p_expected_move_revision bigint default null
) returns bigint language plpgsql set search_path = '' as $$
declare
  placement public.workspace_files;
  moved_revision bigint;
begin
  perform 1 from public.files where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Restore the file first' using errcode = 'P0002'; end if;

  select * into placement from public.workspace_files
  where file_id = p_id and ready_at is not null for update;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  if p_expected_folder_id is distinct from placement.folder_id
    or (p_expected_move_revision is not null and p_expected_move_revision <> placement.move_revision) then
    raise exception 'This file has already moved' using errcode = '40001';
  end if;

  -- The existing placement trigger validates and locks the active destination folder.
  update public.workspace_files set folder_id = p_folder_id
  where file_id = p_id returning move_revision into moved_revision;
  return moved_revision;
end;
$$;
revoke all on function public.move_workspace_file(uuid, uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.move_workspace_file(uuid, uuid, uuid, bigint) to service_role;

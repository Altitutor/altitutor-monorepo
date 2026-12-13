begin;
select plan(8);

insert into public.files (id, filename, mimetype, size_bytes, bucket, storage_path)
values
  ('55500000-0000-4000-8000-000000000040', 'Linked cover.png', 'image/png', 22, 'resources', '555/linked.png'),
  ('55500000-0000-4000-8000-000000000041', 'Unlinked cover.png', 'image/png', 22, 'admin-workspace-files', '555/unlinked.png');
insert into public.topics_files (file_id, topic_id, type)
values ('55500000-0000-4000-8000-000000000040', '30000000-0000-0000-0000-000000000001', 'NOTES');
insert into public.workspace_files (file_id, ready_at)
values ('55500000-0000-4000-8000-000000000041', now());
insert into public.workspace_file_topics (file_id, topic_id)
values ('55500000-0000-4000-8000-000000000040', '30000000-0000-0000-0000-000000000001');

insert into public.forms (id, name)
values ('55500000-0000-4000-8000-000000000042', 'Files visibility check');
insert into public.form_versions (id, form_id, version_number, blocks, thank_you_message)
values ('55500000-0000-4000-8000-000000000043', '55500000-0000-4000-8000-000000000042', 1, '[]', 'Thanks');
update public.forms set latest_published_version_id = '55500000-0000-4000-8000-000000000043'
where id = '55500000-0000-4000-8000-000000000042';
insert into public.workspace_form_response_trash (form_id, deleted_by)
values ('55500000-0000-4000-8000-000000000042', '00000000-0000-0000-0000-000000000001');

select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is((select topic_ids from public.vadmin_workspace_items where id = '55500000-0000-4000-8000-000000000040'),
  array['30000000-0000-0000-0000-000000000001'::uuid], 'internal and teaching links to the same Topic appear once');
select is((select topic_labels->0->>'name' from public.vadmin_workspace_items where id = '55500000-0000-4000-8000-000000000040'),
  (select name from public.topics where id = '30000000-0000-0000-0000-000000000001'), 'staff receive the Topic name for display');
select ok((select not can_trash from public.vadmin_workspace_items where id = '55500000-0000-4000-8000-000000000040'),
  'the catalog preserves teaching resource deletion guards');
select ok((select has_stored_asset and can_trash and topic_ids = '{}'::uuid[] from public.vadmin_workspace_items
  where id = '55500000-0000-4000-8000-000000000041'), 'an unlinked upload is downloadable and matches a no-topic filter');
select ok((select deleted_at is not null from public.vadmin_workspace_items where id = '55500000-0000-4000-8000-000000000042'),
  'trashing form responses sets a catalog-only tombstone');
select is((select latest_published_version_id from public.forms where id = '55500000-0000-4000-8000-000000000042'),
  '55500000-0000-4000-8000-000000000043'::uuid, 'the backing Form retains its published version');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.workspace_form_response_trash), 0::bigint, 'students cannot read private catalog tombstones');
reset role;
delete from public.workspace_form_response_trash where form_id = '55500000-0000-4000-8000-000000000042';
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select ok((select deleted_at is null from public.vadmin_workspace_items where id = '55500000-0000-4000-8000-000000000042'),
  'restoring makes the response table visible again');
reset role;

select * from finish();
rollback;

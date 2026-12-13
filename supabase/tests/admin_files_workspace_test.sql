begin;
select plan(32);

select ok(not has_function_privilege('authenticated','public.reserve_workspace_file(uuid,uuid,text,text,integer,uuid)','execute'),
  'clients cannot reserve arbitrary storage objects outside the server endpoint');
select ok(not has_function_privilege('authenticated','public.move_workspace_file(uuid,uuid,uuid,bigint)','execute'),
  'clients cannot move files outside the authenticated server endpoint');
select ok(has_function_privilege('service_role','public.move_workspace_file(uuid,uuid,uuid,bigint)','execute'),
  'the authorized file endpoint can request guarded moves');

select public.reserve_workspace_file('46400000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001','Shared notes.pdf','application/pdf',22);
select public.reserve_workspace_file('46400000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001','Shared notes.pdf','application/pdf',22);
select throws_ok($$select public.finish_workspace_file('46400000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001')$$,'23514','Upload has not completed',
  'an interrupted upload stays pending');
insert into storage.objects (bucket_id,name,metadata)
values ('admin-workspace-files','46400000-0000-4000-8000-000000000001/original','{"size":22}');
select lives_ok($$select public.finish_workspace_file('46400000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001')$$,'matching object is committed');
select lives_ok($$select public.finish_workspace_file('46400000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001')$$,'upload completion can be retried');
insert into public.workspace_file_topics values ('46400000-0000-4000-8000-000000000001','30000000-0000-0000-0000-000000000001');

insert into public.notes_documents (id,title,content,created_by)
values ('46400000-0000-4000-8000-000000000010','Lesson checklist',
  '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Review the teaching plan."}]}]}',
  '00000000-0000-0000-0000-000000000001');
select public.publish_workspace_skill('46400000-0000-4000-8000-000000000011',
  id,admin_revision,'Use when preparing a lesson.','00000000-0000-0000-0000-000000000001')
from public.notes_documents where id = '46400000-0000-4000-8000-000000000010';
update public.notes_documents set content = '"Unapproved notes"'
  where id = '46400000-0000-4000-8000-000000000010';
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is((select name from public.vadmin_workspace_items where id='46400000-0000-4000-8000-000000000001'),
  'Shared notes.pdf','staff can see a completed untethered upload');
select is((select count(*) from public.vadmin_workspace_items
  where id = '46400000-0000-4000-8000-000000000001'
    and search_vector @@ websearch_to_tsquery('english','shared notes')),
  1::bigint,'search can match the end of a filename above its extension');
select is((select teaching_resource from public.vadmin_workspace_files where id='46400000-0000-4000-8000-000000000001'),
  false,'an internal topic link does not publish the file');
select is((select count(*) from public.workspace_file_topics where file_id='46400000-0000-4000-8000-000000000001'),
  1::bigint,'staff can read their internal Topic relationship');
select is((select is_agent_skill from public.vadmin_workspace_items where id='46400000-0000-4000-8000-000000000010'),
  true,'an approved document is identified in the mixed catalogue');
select is((select content #>> '{content,0,content,0,text}' from public.workspace_skill_revisions where id='46400000-0000-4000-8000-000000000011'),
  'Review the teaching plan.','the published procedure stays pinned after a document edit');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.workspace_file_topics where file_id='46400000-0000-4000-8000-000000000001'),
  0::bigint,'students cannot read the internal Topic relationship');
select is((select count(*) from public.vadmin_workspace_items where id='46400000-0000-4000-8000-000000000001'),
  0::bigint,'students cannot read the file workspace');
select is((select count(*) from public.workspace_skill_revisions where id='46400000-0000-4000-8000-000000000011'),
  0::bigint,'students cannot read approved staff procedures');

reset role;
select public.revoke_workspace_skill('46400000-0000-4000-8000-000000000010','46400000-0000-4000-8000-000000000011');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is((select count(*) from public.workspace_skill_revisions where id='46400000-0000-4000-8000-000000000011'),
  0::bigint,'revoked procedures are excluded from the read boundary');
reset role;
insert into public.staff_subjects (staff_id, subject_id)
select '00000000-0000-0000-0000-000000000010', subject_id
from public.topics where id = '30000000-0000-0000-0000-000000000001'
on conflict do nothing;
insert into public.files (id, filename, mimetype, size_bytes, bucket, storage_path)
select '46400000-0000-4000-8000-000000000020','Catalogue fixture.pdf','application/pdf',22,
  'resources',subject_id || '/464-catalogue-fixture.pdf'
from public.topics where id = '30000000-0000-0000-0000-000000000001';
insert into public.topics_files (id, file_id, topic_id, type)
values ('46400000-0000-4000-8000-000000000021','46400000-0000-4000-8000-000000000020',
  '30000000-0000-0000-0000-000000000001','NOTES');
select throws_ok($$select public.set_workspace_file_trash('46400000-0000-4000-8000-000000000020', true)$$,
  '23514','Remove teaching links first','a published file cannot be moved to trash');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
set local role authenticated;
select is((select count(*) from public.vtutor_files where id='46400000-0000-4000-8000-000000000020'),
  1::bigint,'the linked catalog file is available to an entitled tutor');
reset role;
delete from public.topics_files where id='46400000-0000-4000-8000-000000000021';
set local role authenticated;
select is((select count(*) from public.vtutor_files where id='46400000-0000-4000-8000-000000000020'),
  0::bigint,'last teaching unlink revokes tutor access including storage signing');
reset role;
select lives_ok($$select public.set_workspace_file_trash('46400000-0000-4000-8000-000000000020', true)$$,
  'staff can retire the file when its last teaching link is removed');
select throws_ok($$insert into public.topics_files (id,file_id,topic_id,type)
  values ('46400000-0000-4000-8000-000000000021','46400000-0000-4000-8000-000000000020',
    '30000000-0000-0000-0000-000000000001','NOTES')$$,
  '23514','Restore the file before linking it to a topic','publication refuses a trashed file');
insert into public.notes_folders (id,name,created_by)
values ('46400000-0000-4000-8000-000000000030','Pending folder','00000000-0000-0000-0000-000000000001'),
  ('46400000-0000-4000-8000-000000000031','Live folder','00000000-0000-0000-0000-000000000001');
select public.reserve_workspace_file('46400000-0000-4000-8000-000000000032',
  '00000000-0000-0000-0000-000000000001','Draft.pdf','application/pdf',22,
  '46400000-0000-4000-8000-000000000030');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select lives_ok($$delete from public.notes_folders where id = '46400000-0000-4000-8000-000000000030'$$,
  'unfinished uploads do not prevent empty folder retirement');
select throws_ok($$update public.workspace_files set folder_id = '46400000-0000-4000-8000-000000000030'
  where file_id = '46400000-0000-4000-8000-000000000001'$$,
  '23514','Folder is no longer available','a stale move cannot file an item under a retired folder');
insert into storage.objects (bucket_id,name,metadata)
values ('admin-workspace-files','46400000-0000-4000-8000-000000000032/original','{"size":22}');
select public.finish_workspace_file('46400000-0000-4000-8000-000000000032','00000000-0000-0000-0000-000000000001');
select ok(exists(select 1 from public.workspace_files where file_id = '46400000-0000-4000-8000-000000000032'
  and ready_at is not null and folder_id is null),'a completed upload falls back to Files root after its folder retires');
update public.workspace_files set folder_id = '46400000-0000-4000-8000-000000000031'
  where file_id = '46400000-0000-4000-8000-000000000001';
select throws_ok($$delete from public.notes_folders where id = '46400000-0000-4000-8000-000000000031'$$,
  '23514','Folder contains files','a completed file blocks folder retirement');

insert into public.notes_folders (id,name,created_by)
values ('46400000-0000-4000-8000-000000000033','Other folder','00000000-0000-0000-0000-000000000001');
insert into public.files (id, filename, mimetype, size_bytes, bucket, storage_path)
values ('46400000-0000-4000-8000-000000000034','Move fixture.pdf','application/pdf',22,
  'admin-workspace-files','46400000-0000-4000-8000-000000000034/original');
insert into public.workspace_files (file_id,ready_at)
values ('46400000-0000-4000-8000-000000000034', now());
set local role service_role;
select is(public.move_workspace_file('46400000-0000-4000-8000-000000000034','46400000-0000-4000-8000-000000000031'),
  1::bigint,'a move returns the revision of the resulting placement');
select is(public.move_workspace_file('46400000-0000-4000-8000-000000000034','46400000-0000-4000-8000-000000000033',
  '46400000-0000-4000-8000-000000000031',1),2::bigint,'a later move advances the revision');
select is(public.move_workspace_file('46400000-0000-4000-8000-000000000034','46400000-0000-4000-8000-000000000031',
  '46400000-0000-4000-8000-000000000033',2),3::bigint,'revisiting a folder does not reuse its earlier revision');
select throws_ok($$select public.move_workspace_file('46400000-0000-4000-8000-000000000034',null,
  '46400000-0000-4000-8000-000000000031',1)$$,
  '40001','This file has already moved','an old undo cannot reverse a more recent move to the same folder');
select is(public.move_workspace_file('46400000-0000-4000-8000-000000000034',null,
  '46400000-0000-4000-8000-000000000031',3),4::bigint,'undo with the current receipt restores the original location');
select public.set_workspace_file_trash('46400000-0000-4000-8000-000000000034', true);
select throws_ok($$select public.move_workspace_file('46400000-0000-4000-8000-000000000034','46400000-0000-4000-8000-000000000031',null,4)$$,
  'P0002','Restore the file first','a move cannot change the placement of a trashed file');
select ok(exists(select 1 from public.workspace_files where file_id = '46400000-0000-4000-8000-000000000034'
  and folder_id is null and move_revision = 4),'a refused move leaves the placement and revision intact');
reset role;
select * from finish();
rollback;

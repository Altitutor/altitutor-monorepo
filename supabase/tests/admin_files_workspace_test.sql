begin;
select plan(13);

select ok(not has_function_privilege('authenticated','public.reserve_workspace_file(uuid,uuid,text,text,integer,uuid)','execute'),
  'clients cannot reserve arbitrary storage objects outside the server endpoint');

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
select * from finish();
rollback;

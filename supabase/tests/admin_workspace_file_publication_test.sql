begin;
select plan(13);

select ok(not has_function_privilege('authenticated', 'public.set_workspace_file_student_publication(uuid,boolean,boolean)', 'execute'),
  'only the guarded server write path can change publication');
select public.reserve_workspace_file('55500000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001','Independent.pdf','application/pdf',22);
insert into storage.objects (bucket_id,name,metadata)
values ('admin-workspace-files','55500000-0000-4000-8000-000000000001/original','{"size":22}');
select public.finish_workspace_file('55500000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000001');
insert into public.workspace_file_topics values ('55500000-0000-4000-8000-000000000001','30000000-0000-0000-0000-000000000001');

select set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select is((select count(*) from public.vstudent_published_workspace_files), 0::bigint, 'a Topic link does not publish an upload');
select is((select count(*) from storage.objects where name='55500000-0000-4000-8000-000000000001/original'), 0::bigint, 'private file cannot be signed by a student');
reset role;

delete from public.workspace_file_topics where file_id='55500000-0000-4000-8000-000000000001';
select lives_ok($$select public.set_workspace_file_student_publication('55500000-0000-4000-8000-000000000001',false,true)$$,
  'publication works without a Topic');
set local role authenticated;
select is((select count(*) from public.vstudent_published_workspace_files where id='55500000-0000-4000-8000-000000000001'), 1::bigint, 'students can discover a published upload');
select is((select storage_path from public.vstudent_published_workspace_files where id='55500000-0000-4000-8000-000000000001'),
  '55500000-0000-4000-8000-000000000001/original','the student download facade supplies the exact authorized storage key');
reset role;

insert into public.workspace_file_topics values ('55500000-0000-4000-8000-000000000001','30000000-0000-0000-0000-000000000001');
select public.set_workspace_file_student_publication('55500000-0000-4000-8000-000000000001',true,false);
select is((select count(*) from public.workspace_file_topics where file_id='55500000-0000-4000-8000-000000000001'), 1::bigint, 'hiding a file preserves its Topic link');
set local role authenticated;
select is((select count(*) from public.vstudent_published_workspace_files), 0::bigint, 'private files disappear from student Resources');
select is((select count(*) from storage.objects where name='55500000-0000-4000-8000-000000000001/original'), 0::bigint, 'new file reads are denied after unpublishing');
reset role;

-- The subject resource JSON and individual Topic resource facades share the same gate.
insert into public.students_online_access_manual (student_id, subject_id)
select '10000000-0000-0000-0000-000000000001', subject_id
from public.topics where id = '30000000-0000-0000-0000-000000000001'
on conflict do nothing;
insert into public.topics (id, subject_id, name)
select '55500000-0000-4000-8000-000000000002', subject_id, 'Publication fixture'
from public.topics where id = '30000000-0000-0000-0000-000000000001';
insert into public.files (id, filename, mimetype, size_bytes, storage_provider, external_url)
values ('55500000-0000-4000-8000-000000000003','External lesson','application/pdf',0,
  'external','https://example.com/external-lesson.pdf');
insert into public.topics_files (id, topic_id, file_id, type)
values ('55500000-0000-4000-8000-000000000004','55500000-0000-4000-8000-000000000002',
  '55500000-0000-4000-8000-000000000003','NOTES');
set local role authenticated;
select is((select external_url from public.vstudent_topics_files
  where id = '55500000-0000-4000-8000-000000000004'),
  'https://example.com/external-lesson.pdf', 'existing teaching links remain visible to an entitled student');
select is((select files -> 0 ->> 'external_url' from public.vstudent_subject_resources
  where topic_id = '55500000-0000-4000-8000-000000000002'),
  'https://example.com/external-lesson.pdf', 'the nested subject Resources view includes a published legacy link');
reset role;
select public.set_workspace_file_student_publication('55500000-0000-4000-8000-000000000003',true,false);
set local role authenticated;
select is((select count(*) from public.vstudent_topics_files
  where id = '55500000-0000-4000-8000-000000000004'), 0::bigint,
  'private external teaching links disappear from the Topic resource view');
select is((select files -> 0 ->> 'external_url' from public.vstudent_subject_resources
  where topic_id = '55500000-0000-4000-8000-000000000002'), null::text,
  'private external teaching links also disappear from the subject Resources JSON');
reset role;

select * from finish();
rollback;

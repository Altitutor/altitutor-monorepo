BEGIN;
SELECT no_plan();
INSERT INTO public.files(id,filename,mimetype,size_bytes,storage_provider,bucket,storage_path) VALUES
('a5980000-0000-4000-8000-000000000121','Reading passage.pdf','application/pdf',100,'supabase','ucat-learning','fixture/passage.pdf'),
('a5980000-0000-4000-8000-000000000122','Teaching diagram.pdf','application/pdf',100,'supabase','ucat-learning','fixture/diagram.pdf');
INSERT INTO public.ucat_learning_module_blocks(id,learning_module_id,block_type,index,require_completion_before_next,content,file_id,question_id) VALUES
('a5980000-0000-4000-8000-000000000123','f2000000-0000-4000-8000-000000000001','video',10000,false,'{"url":"https://example.org/video"}'::jsonb,NULL,NULL),
('a5980000-0000-4000-8000-000000000124','f2000000-0000-4000-8000-000000000001','file',10001,false,'{}'::jsonb,'a5980000-0000-4000-8000-000000000121',NULL),
('a5980000-0000-4000-8000-000000000125','f2000000-0000-4000-8000-000000000001','question',10002,false,'{}'::jsonb,NULL,(SELECT id FROM public.ucat_questions WHERE deleted_at IS NULL LIMIT 1)),
('a5980000-0000-4000-8000-000000000126','f2000000-0000-4000-8000-000000000001','file',10003,false,'{}'::jsonb,'a5980000-0000-4000-8000-000000000122',NULL);
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000081',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '330 days',end_at + interval '330 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000081','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000081');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000081','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000081',0,'learning-module','f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000082' WHERE session_id='a5980000-0000-4000-8000-000000000081';
SELECT is(public.ucat_live_cast_lesson_file_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000124'),1::bigint,'DEV-598: a linked Lesson file is selected by its placement');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081',1)->>'fileId','a5980000-0000-4000-8000-000000000121','DEV-598: the selected source identifies only the linked file');
SELECT ok(position('fixture/passage.pdf' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081',1)::text)=0,'DEV-598: the presented source does not expose storage paths');
SELECT is(public.ucat_live_cast_lesson_file_asset('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081',1),'{"fileId":"a5980000-0000-4000-8000-000000000121","bucket":"ucat-learning","path":"fixture/passage.pdf"}'::jsonb,'DEV-598: the server can resolve only the current linked file for signing');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_file_asset('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000081',1)$$,'42501','Not present in this UCAT session','DEV-598: an unassigned tutor cannot resolve the file');
UPDATE public.ucat_learning_module_blocks SET file_id='a5980000-0000-4000-8000-000000000122' WHERE id='a5980000-0000-4000-8000-000000000124';
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_file_asset('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081',1)$$,'PT409','Cast is no longer current','DEV-598: replacing the linked file revokes its prior source');
SELECT is(public.ucat_live_cast_lesson_file_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000126'),2::bigint,'DEV-598: a linked teaching file remains selectable immediately after a question');
SELECT is(public.ucat_live_cast_lesson_file_asset('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081',2)->>'path','fixture/diagram.pdf','DEV-598: the presenter resolves the adjacent teaching file');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_file_asset('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000081',2)$$,'42501','Not present in this UCAT session','DEV-598: an unassigned tutor cannot resolve the adjacent teaching file');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_lesson_file_asset(uuid,uuid,bigint)','EXECUTE') AND NOT has_function_privilege('authenticated','public.ucat_live_cast_lesson_file_begin(uuid,uuid,uuid,uuid)','EXECUTE'),'DEV-598: file source and signing lookup are service-only');
SELECT * FROM finish();
ROLLBACK;

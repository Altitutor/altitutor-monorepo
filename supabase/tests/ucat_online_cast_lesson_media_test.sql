BEGIN;
SELECT no_plan();
UPDATE public.ucat_online_cast_configuration SET enabled = true WHERE singleton;
INSERT INTO public.files(id,filename,mimetype,size_bytes,storage_provider,bucket,storage_path) VALUES
('a5980000-0000-4000-8000-000000000121','Reading passage.pdf','application/pdf',100,'supabase','ucat-learning','fixture/passage.pdf'),
('a5980000-0000-4000-8000-000000000122','Teaching diagram.pdf','application/pdf',100,'supabase','ucat-learning','fixture/diagram.pdf');
INSERT INTO public.ucat_learning_module_blocks(id,learning_module_id,block_type,index,require_completion_before_next,content,file_id,question_id) VALUES
('a5980000-0000-4000-8000-000000000123','f2000000-0000-4000-8000-000000000001','video',10000,false,'{"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"}'::jsonb,NULL,NULL),
('a5980000-0000-4000-8000-000000000124','f2000000-0000-4000-8000-000000000001','file',10001,false,'{}'::jsonb,'a5980000-0000-4000-8000-000000000121',NULL),
('a5980000-0000-4000-8000-000000000125','f2000000-0000-4000-8000-000000000001','question',10002,false,'{}'::jsonb,NULL,(SELECT id FROM public.ucat_questions WHERE deleted_at IS NULL LIMIT 1)),
('a5980000-0000-4000-8000-000000000126','f2000000-0000-4000-8000-000000000001','file',10003,false,'{}'::jsonb,'a5980000-0000-4000-8000-000000000122',NULL),
('a5980000-0000-4000-8000-000000000127','f2000000-0000-4000-8000-000000000001','question',10004,false,'{}'::jsonb,NULL,(SELECT id FROM public.ucat_questions WHERE deleted_at IS NULL LIMIT 1)),
('a5980000-0000-4000-8000-000000000128','f2000000-0000-4000-8000-000000000001','video',10005,false,'{"url":"https://vimeo.com/123456"}'::jsonb,NULL,NULL);
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000081',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '330 days',end_at + interval '330 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000081','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.sessions_students(session_id,student_id) VALUES
('a5980000-0000-4000-8000-000000000081','10000000-0000-0000-0000-000000000001'),
('a5980000-0000-4000-8000-000000000081','10000000-0000-0000-0000-000000000002');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000081');
INSERT INTO public.ucat_live_session_delivery(session_id,online) VALUES ('a5980000-0000-4000-8000-000000000081',true);
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000081','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence(session_id,student_id) VALUES
('a5980000-0000-4000-8000-000000000081','10000000-0000-0000-0000-000000000001'),
('a5980000-0000-4000-8000-000000000081','10000000-0000-0000-0000-000000000002');
UPDATE public.students SET ucat_signup_completed_at = now() WHERE id IN ('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000081',0,'learning-module','f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000082' WHERE session_id='a5980000-0000-4000-8000-000000000081';
SELECT is(public.ucat_online_cast_present_media('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000124','file'),1::bigint,'DEV-598: the tutor selects a linked PDF');
SELECT is(public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000081')->>'kind','file','DEV-598: the first viewer sees the PDF selection');
SELECT is(public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081')->>'kind','file','DEV-598: the second viewer sees the same PDF selection');
SELECT ok(position('fixture/passage.pdf' in public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000081')::text)=0,'DEV-598: the audience snapshot does not expose storage paths');
SELECT is(public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000081',1)->>'path','fixture/passage.pdf','DEV-598: the server resolves the selected PDF for an allowed viewer');
SELECT throws_ok($$SELECT public.ucat_online_cast_present_media('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000099','file')$$,'PT409',NULL,'DEV-598: an unrelated placement cannot be selected');
SELECT throws_ok($$SELECT public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000003','a5980000-0000-4000-8000-000000000081',1)$$,'42501',NULL,'DEV-598: an unassigned viewer cannot resolve the PDF');
DELETE FROM public.sessions_students WHERE session_id='a5980000-0000-4000-8000-000000000081' AND student_id='10000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000081',1)$$,'42501',NULL,'DEV-598: a removed viewer cannot get a fresh PDF URL');
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000081')$$,'42501',NULL,'DEV-598: a removed viewer loses the snapshot');
SELECT is(public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081')->>'kind','file','DEV-598: removing one viewer leaves the other viewer selection');
UPDATE public.ucat_learning_module_blocks SET file_id='a5980000-0000-4000-8000-000000000122' WHERE id='a5980000-0000-4000-8000-000000000124';
SELECT throws_ok($$SELECT public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081',1)$$,'PT409',NULL,'DEV-598: replacing the linked PDF invalidates the old generation');
SELECT is(public.ucat_online_cast_present_media('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000123','video'),2::bigint,'DEV-598: selecting a linked video changes the generation');
SELECT is(public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081')->>'kind','video','DEV-598: the retained viewer sees the video selection');
SELECT throws_ok($$SELECT public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081',1)$$,'PT409',NULL,'DEV-598: the old PDF generation cannot be reused after selection changes');
UPDATE public.ucat_learning_module_blocks SET content='{"url":"https://vimeo.com/123456"}'::jsonb WHERE id='a5980000-0000-4000-8000-000000000123';
SELECT throws_ok($$SELECT public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081',2)$$,'PT409',NULL,'DEV-598: editing the video source invalidates the old generation');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_online_cast_present_media(uuid,uuid,uuid,uuid,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.ucat_online_cast_student_media(uuid,uuid,bigint)','EXECUTE') AND NOT has_function_privilege('authenticated','public.ucat_online_cast_student_snapshot_with_media(uuid,uuid)','EXECUTE'),'DEV-598: media selection and lookup are service-only');
SELECT ok(NOT has_table_privilege('authenticated','public.ucat_online_cast_lesson_media','SELECT') AND NOT has_table_privilege('service_role','public.ucat_online_cast_lesson_media','SELECT'),'DEV-598: selected media metadata remains internal');
SELECT is(public.ucat_online_cast_present_media('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000126','file'),3::bigint,'DEV-598: a linked teaching file remains selectable immediately after a question');
SELECT is(public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081',3)->>'path','fixture/diagram.pdf','DEV-598: an allowed viewer resolves the adjacent teaching file');
SELECT throws_ok($$SELECT public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000081',3)$$,'42501',NULL,'DEV-598: a removed viewer cannot resolve the adjacent teaching file');
SELECT is(public.ucat_online_cast_present_media('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000081','a5980000-0000-4000-8000-000000000082','a5980000-0000-4000-8000-000000000128','video'),4::bigint,'DEV-598: a linked teaching video remains selectable immediately after a question');
SELECT is(public.ucat_online_cast_student_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081',4)->>'url','https://vimeo.com/123456','DEV-598: an allowed viewer resolves the adjacent teaching video');
UPDATE public.ucat_online_cast_configuration SET enabled = false WHERE singleton;
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot_with_media('10000000-0000-0000-0000-000000000002','a5980000-0000-4000-8000-000000000081')$$,'42501',NULL,'DEV-598: the default-off gate prevents audience access');
SELECT * FROM finish();
ROLLBACK;

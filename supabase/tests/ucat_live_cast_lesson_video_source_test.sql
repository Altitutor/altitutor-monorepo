BEGIN;
SELECT no_plan();
INSERT INTO public.ucat_learning_module_blocks(id,learning_module_id,block_type,index,require_completion_before_next,content,question_id) VALUES
('a5980000-0000-4000-8000-000000000131','f2000000-0000-4000-8000-000000000001','text',9999,false,'{}'::jsonb,NULL),
('a5980000-0000-4000-8000-000000000132','f2000000-0000-4000-8000-000000000001','video',10000,false,'{"url":"https://youtu.be/dQw4w9WgXcQ","notes":"PRIVATE EXPLANATION"}'::jsonb,NULL),
('a5980000-0000-4000-8000-000000000133','f2000000-0000-4000-8000-000000000001','question',10001,false,'{}'::jsonb,(SELECT id FROM public.ucat_questions WHERE deleted_at IS NULL LIMIT 1)),
('a5980000-0000-4000-8000-000000000134','f2000000-0000-4000-8000-000000000001','video',10002,false,'{"url":"https://youtu.be/dQw4w9WgXcQ"}'::jsonb,NULL);
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000091',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '360 days',end_at + interval '360 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000091','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000091');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000091','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('a5980000-0000-4000-8000-000000000092','a5980000-0000-4000-8000-000000000091',0,'learning-module','f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000092' WHERE session_id='a5980000-0000-4000-8000-000000000091';
SELECT is(public.ucat_live_cast_lesson_video_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000091','a5980000-0000-4000-8000-000000000092','a5980000-0000-4000-8000-000000000132'),1::bigint,'DEV-598: a Lesson video is selected by its placement');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000091',1)->>'videoUrl','https://youtu.be/dQw4w9WgXcQ','DEV-598: the video source carries its authored URL');
SELECT ok(position('PRIVATE EXPLANATION' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000091',1)::text)=0,'DEV-598: video notes do not reach the cast');
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000091',1)$$,'42501','Not present in this UCAT session','DEV-598: an unrelated tutor cannot read a video source');
UPDATE public.ucat_learning_module_blocks SET content=jsonb_set(content,'{url}',to_jsonb('https://vimeo.com/123456'::text)) WHERE id='a5980000-0000-4000-8000-000000000132';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000091',1)$$,'PT409','Cast is no longer current','DEV-598: editing the video invalidates the prior source');
SELECT is(public.ucat_live_cast_lesson_video_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000091','a5980000-0000-4000-8000-000000000092','a5980000-0000-4000-8000-000000000134'),2::bigint,'DEV-598: a linked teaching video remains selectable immediately after a question');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000091',2)->>'videoUrl','https://youtu.be/dQw4w9WgXcQ','DEV-598: the presenter resolves the adjacent teaching video');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_lesson_video_begin(uuid,uuid,uuid,uuid)','EXECUTE'),'DEV-598: video source selection is service-only');
SELECT * FROM finish();
ROLLBACK;

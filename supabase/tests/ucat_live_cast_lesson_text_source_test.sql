BEGIN;
SELECT no_plan();
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000071',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '300 days',end_at + interval '300 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000071','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000071');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000071','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_learning_module_blocks(id,learning_module_id,block_type,index,require_completion_before_next,content,question_id) VALUES
('a5980000-0000-4000-8000-000000000110','f2000000-0000-4000-8000-000000000001','video',10000,false,'{"url":"https://example.org/video"}'::jsonb,NULL),
('a5980000-0000-4000-8000-000000000111','f2000000-0000-4000-8000-000000000001','text',10001,false,'{"body":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Read the passage before choosing an answer."}]}]}}'::jsonb,NULL),
('a5980000-0000-4000-8000-000000000112','f2000000-0000-4000-8000-000000000001','question',10002,false,'{}'::jsonb,(SELECT id FROM public.ucat_questions WHERE deleted_at IS NULL LIMIT 1)),
('a5980000-0000-4000-8000-000000000113','f2000000-0000-4000-8000-000000000001','text',10003,false,'{"body":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The correct answer is B."}]}]}}'::jsonb,NULL),
('a5980000-0000-4000-8000-000000000114','f2000000-0000-4000-8000-000000000001','text',10004,false,'{"body":{"type":"doc","content":[{"type":"image","attrs":{"src":"https://example.org/unlinked.png"}}]}}'::jsonb,NULL);
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000071',0,'learning-module','f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000072',revision=1 WHERE session_id='a5980000-0000-4000-8000-000000000071';
SELECT is(public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000111'),1::bigint,'DEV-598: a safe text placement can be presented');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071',1)->'projection'->>'stem','Read the passage before choosing an answer.','DEV-598: the cast shows the selected text');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071',1)->>'itemId','a5980000-0000-4000-8000-000000000111','DEV-598: the text source names the placement');
SELECT is(public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071',1),'[]'::jsonb,'DEV-598: text without linked images needs no signed assets');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000113')$$,'PT409','Lesson content unavailable','DEV-598: a text explanation immediately after a question is not presented');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000110')$$,'PT409','Lesson content unavailable','DEV-598: unsupported video does not use the text source');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000114')$$,'PT409','Lesson content unavailable','DEV-598: unlinked Lesson images fail closed');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000071','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000111')$$,'42501','Not present in this UCAT session','DEV-598: an unassigned tutor cannot present text');
UPDATE public.ucat_learning_module_blocks SET index=10005 WHERE id='a5980000-0000-4000-8000-000000000110';
UPDATE public.ucat_learning_module_blocks SET index=10000 WHERE id='a5980000-0000-4000-8000-000000000112';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000071',1)$$,'PT409','Cast is no longer current','DEV-598: changing the source into an adjacent question explanation revokes it');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_lesson_text_begin(uuid,uuid,uuid,uuid)','EXECUTE'),'DEV-598: text source selection is service-only');
SELECT * FROM finish();
ROLLBACK;

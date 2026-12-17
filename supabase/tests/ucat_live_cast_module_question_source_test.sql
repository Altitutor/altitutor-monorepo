BEGIN;
SELECT no_plan();
INSERT INTO public.ucat_learning_module_blocks(id,learning_module_id,block_type,index,require_completion_before_next,content,question_id)
VALUES ('a5980000-0000-4000-8000-000000000101','f2000000-0000-4000-8000-000000000001','question',10001,false,'{}'::jsonb,'b6fca339-3b3c-21de-c209-df157db4c55d'), ('a5980000-0000-4000-8000-000000000102','f2000000-0000-4000-8000-000000000001','question',10002,false,'{}'::jsonb,'b6fca339-3b3c-21de-c209-df157db4c55d');
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000051',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '260 days',end_at + interval '260 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000051','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000051');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000051','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('a5980000-0000-4000-8000-000000000052','a5980000-0000-4000-8000-000000000051',0,'learning-module','f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000052' WHERE session_id='a5980000-0000-4000-8000-000000000051';
SELECT public.ucat_live_cast_module_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051','a5980000-0000-4000-8000-000000000052','a5980000-0000-4000-8000-000000000101','b6fca339-3b3c-21de-c209-df157db4c55d');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051',1)->>'moduleBlockId','a5980000-0000-4000-8000-000000000101','DEV-598: a Lesson question is keyed to its source placement');
SELECT ok(position('answerKeyValue' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051',1)::text)=0 AND position('answerExplanation' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051',1)::text)=0,'DEV-598: a Lesson source excludes answer keys and explanations');
SELECT throws_ok($$SELECT public.ucat_live_cast_module_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051','a5980000-0000-4000-8000-000000000052','a5980000-0000-4000-8000-000000000101',(SELECT id FROM public.ucat_questions WHERE id <> 'b6fca339-3b3c-21de-c209-df157db4c55d' AND deleted_at IS NULL ORDER BY id LIMIT 1))$$,'22023','Question is not in this block','DEV-598: a different question is not authorized by the placement');
SELECT throws_ok($$SELECT public.ucat_live_cast_module_begin('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000051','a5980000-0000-4000-8000-000000000052','a5980000-0000-4000-8000-000000000101','b6fca339-3b3c-21de-c209-df157db4c55d')$$,'42501','Not present in this UCAT session','DEV-598: another tutor cannot select without assignment and presence');
SELECT public.ucat_live_cast_module_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051','a5980000-0000-4000-8000-000000000052','a5980000-0000-4000-8000-000000000102','b6fca339-3b3c-21de-c209-df157db4c55d');
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051',1)$$,'PT409','Cast is no longer current','DEV-598: a repeated question in a different placement invalidates the prior source');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051',2)->>'moduleBlockId','a5980000-0000-4000-8000-000000000102','DEV-598: the repeated placement has its own source identity');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_module_begin(uuid,uuid,uuid,uuid,uuid)','EXECUTE'),'DEV-598: Lesson source selection is service-only');
UPDATE public.ucat_learning_module_blocks SET deleted_at=now() WHERE id='a5980000-0000-4000-8000-000000000102';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000051',2)$$,'PT409','Cast is no longer current','DEV-598: removing the selected Lesson placement revokes the source');
SELECT * FROM finish();
ROLLBACK;

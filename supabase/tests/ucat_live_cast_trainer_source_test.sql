BEGIN;
SELECT no_plan();
INSERT INTO public.ucat_skill_trainer_items(id,skill_trainer_id,content,is_active,approval_status,approved_at) VALUES
('b1000001-0000-4000-8000-000000000011','a1000001-0000-4000-8000-000000000001','{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The hospital opened a new wing. Nurses trained on the ward daily. Dr Patel led the pilot."}]}]},"keywords":[{"id":"kw1","text":"hospital","target_sentence_index":0},{"id":"kw2","text":"Nurses","target_sentence_index":1},{"id":"kw3","text":"Patel","target_sentence_index":2}]}'::jsonb,true,'approved',now()),
('b1000001-0000-4000-8000-000000000021','a1000001-0000-4000-8000-000000000002','{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The climate in London is mild. Many discuss climate policy each year."}]}]},"concept":"climate","occurrences":[{"start":4,"end":11},{"start":44,"end":51}]}'::jsonb,true,'approved',now()),
('b1000001-0000-4000-8000-000000000031','a1000001-0000-4000-8000-000000000003','{"statement":"All mammals breathe air. Whales are mammals. Therefore whales breathe air.","answer":true}'::jsonb,true,'approved',now()),
('b1000001-0000-4000-8000-000000000041','a1000001-0000-4000-8000-000000000004','{"expression":"17 + 8","answer":25}'::jsonb,true,'approved',now()),
('b1000001-0000-4000-8000-000000000051','a1000001-0000-4000-8000-000000000005','{"button_sequence":["7","+","3"],"label":"7 + 3"}'::jsonb,true,'approved',now()),
('b1000001-0000-4000-8000-000000000061','a1000001-0000-4000-8000-000000000006','{"expression":"15% of 200","answer":30}'::jsonb,true,'approved',now())
ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,is_active=EXCLUDED.is_active,approval_status=EXCLUDED.approval_status,approved_at=EXCLUDED.approved_at;
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000061',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '270 days',end_at + interval '270 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000061','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000061');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000061','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id,trainer_item_ids) VALUES
('a5980000-0000-4000-8000-000000000062','a5980000-0000-4000-8000-000000000061',0,'skill-trainer','a1000001-0000-4000-8000-000000000001',ARRAY['b1000001-0000-4000-8000-000000000011'::uuid]),
('a5980000-0000-4000-8000-000000000063','a5980000-0000-4000-8000-000000000061',1,'skill-trainer','a1000001-0000-4000-8000-000000000002',ARRAY['b1000001-0000-4000-8000-000000000021'::uuid]),
('a5980000-0000-4000-8000-000000000064','a5980000-0000-4000-8000-000000000061',2,'skill-trainer','a1000001-0000-4000-8000-000000000003',ARRAY['b1000001-0000-4000-8000-000000000031'::uuid]),
('a5980000-0000-4000-8000-000000000065','a5980000-0000-4000-8000-000000000061',3,'skill-trainer','a1000001-0000-4000-8000-000000000004',ARRAY['b1000001-0000-4000-8000-000000000041'::uuid]),
('a5980000-0000-4000-8000-000000000066','a5980000-0000-4000-8000-000000000061',4,'skill-trainer','a1000001-0000-4000-8000-000000000005',ARRAY['b1000001-0000-4000-8000-000000000051'::uuid]),
('a5980000-0000-4000-8000-000000000067','a5980000-0000-4000-8000-000000000061',5,'skill-trainer','a1000001-0000-4000-8000-000000000006',ARRAY['b1000001-0000-4000-8000-000000000061'::uuid]);
CREATE TEMP TABLE trainer_source_results (trainer_key text, source jsonb);
DO $$
DECLARE row record; generation bigint;
BEGIN
  FOR row IN SELECT block.id, block.trainer_item_ids[1] AS item_id, trainer.key FROM public.ucat_live_session_blocks block JOIN public.ucat_skill_trainers trainer ON trainer.id=block.resource_id WHERE block.session_id='a5980000-0000-4000-8000-000000000061' ORDER BY block.position LOOP
    UPDATE public.ucat_live_sessions SET active_block_id=row.id,revision=revision+1 WHERE session_id='a5980000-0000-4000-8000-000000000061';
    generation := public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061',row.id,NULL,row.item_id);
    INSERT INTO trainer_source_results VALUES (row.key, public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061',generation));
  END LOOP;
END;
$$;
SELECT is((SELECT count(*) FROM trainer_source_results),6::bigint,'DEV-598: all six direct trainer kinds produce a scoped source');
SELECT ok((SELECT bool_and(source->>'sourceKind'='trainer' AND source->>'itemId' IS NOT NULL AND position('target_sentence_index' in source::text)=0 AND position('occurrences' in source::text)=0 AND position('"answer"' in source::text)=0) FROM trainer_source_results),'DEV-598: trainer source projections exclude answer metadata');
SELECT is((SELECT source->'projection'->>'prompt' FROM trainer_source_results WHERE trainer_key='mental_maths'),'17 + 8','DEV-598: a mental maths prompt is displayed without its answer');
SELECT is((SELECT source->'projection'->'options' FROM trainer_source_results WHERE trainer_key='find_word'),'["Nurses", "Patel", "hospital"]'::jsonb,'DEV-598: words remain available without target sentence indices');
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000067',NULL,'b1000001-0000-4000-8000-000000000062')$$,'22023','Trainer item is not in this block','DEV-598: an unqueued trainer item is rejected');
UPDATE public.ucat_skill_trainer_items SET content=content || '{"answer": 999}'::jsonb WHERE id='b1000001-0000-4000-8000-000000000061';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061',6)$$,'PT409','Cast is no longer current','DEV-598: a changed trainer item invalidates the source');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_trainer_begin(uuid,uuid,uuid,uuid,uuid)','EXECUTE'),'DEV-598: trainer source selection is service-only');
INSERT INTO public.ucat_learning_module_blocks(id,learning_module_id,block_type,index,require_completion_before_next,content,skill_trainer_id) VALUES ('a5980000-0000-4000-8000-000000000103','f2000000-0000-4000-8000-000000000001','skill_trainer',10003,false,'{}'::jsonb,'a1000001-0000-4000-8000-000000000001');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id) VALUES ('a5980000-0000-4000-8000-000000000068','a5980000-0000-4000-8000-000000000061',6,'learning-module','f2000000-0000-4000-8000-000000000001');
UPDATE public.ucat_live_module_trainer_queues SET item_ids=ARRAY['b1000001-0000-4000-8000-000000000011'::uuid] WHERE block_id='a5980000-0000-4000-8000-000000000068' AND module_block_id='a5980000-0000-4000-8000-000000000103';
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000068',revision=revision+1 WHERE session_id='a5980000-0000-4000-8000-000000000061';
SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000068','a5980000-0000-4000-8000-000000000103','b1000001-0000-4000-8000-000000000011');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061',7)->>'moduleBlockId','a5980000-0000-4000-8000-000000000103','DEV-598: an embedded trainer source names its Lesson placement');
SELECT is(public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061',7),'[]'::jsonb,'DEV-598: trainer content without linked images needs no signed assets');
UPDATE public.ucat_learning_module_blocks SET deleted_at=now() WHERE id='a5980000-0000-4000-8000-000000000103';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061',7)$$,'PT409','Cast is no longer current','DEV-598: removing an embedded trainer placement revokes its source');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000066',revision=revision+1 WHERE session_id='a5980000-0000-4000-8000-000000000061';
UPDATE public.ucat_skill_trainer_items SET content='{"button_sequence":["1","2","×","5","MRC"],"answer":"private answer","explanation":"private explanation"}'::jsonb WHERE id='b1000001-0000-4000-8000-000000000051';
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000099','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000066',NULL,'b1000001-0000-4000-8000-000000000051')$$,'42501','Not present in this UCAT session','DEV-598: an unauthorized tutor cannot cast an unlabeled Numpad item');
SELECT lives_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000066',NULL,'b1000001-0000-4000-8000-000000000051')$$,'DEV-598: an unlabeled Numpad item can be cast');
SELECT is((SELECT projection->>'prompt' FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000061'),'1 2 × 5 MRC','DEV-598: cast shows the same target keys as the Numpad player');
SELECT is((SELECT projection FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000061'),'{"stem":"","prompt":"1 2 × 5 MRC","options":[],"stemRich":null,"promptRich":null,"optionsRich":[]}'::jsonb,'DEV-598: the Numpad projection excludes answers and explanations');
UPDATE public.ucat_skill_trainer_items SET content='{"button_sequence":[]}'::jsonb WHERE id='b1000001-0000-4000-8000-000000000051';
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000066',NULL,'b1000001-0000-4000-8000-000000000051')$$,'PT409','Trainer item unavailable','DEV-598: an empty target remains unavailable');
UPDATE public.ucat_skill_trainer_items SET content='{"button_sequence":["1",{"answer":"private"}]}'::jsonb WHERE id='b1000001-0000-4000-8000-000000000051';
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000066',NULL,'b1000001-0000-4000-8000-000000000051')$$,'PT409','Trainer item unavailable','DEV-598: non-string target keys remain unavailable');
UPDATE public.ucat_skill_trainer_items SET content='{"button_sequence":["1","private answer"]}'::jsonb WHERE id='b1000001-0000-4000-8000-000000000051';
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000066',NULL,'b1000001-0000-4000-8000-000000000051')$$,'PT409','Trainer item unavailable','DEV-598: arbitrary text is not a calculator target key');
UPDATE public.ucat_skill_trainer_items SET content='{"button_sequence":["1","="]}'::jsonb WHERE id='b1000001-0000-4000-8000-000000000051';
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000061','a5980000-0000-4000-8000-000000000066',NULL,'b1000001-0000-4000-8000-000000000051')$$,'PT409','Trainer item unavailable','DEV-598: the submit key cannot become a target key');
SELECT * FROM finish();
ROLLBACK;

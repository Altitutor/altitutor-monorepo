BEGIN;
CREATE TEMP TABLE trainer_image_fixture AS SELECT id FROM public.question_stems WHERE deleted_at IS NULL ORDER BY id LIMIT 1;
INSERT INTO public.files(id,filename,mimetype,size_bytes,storage_provider,bucket,storage_path) VALUES
('a5980000-0000-4000-8000-000000000151','Training diagram.png','image/png',100,'supabase','ucat-images','fixture/training-diagram.png'),
('a5980000-0000-4000-8000-000000000152','Unrelated image.png','image/png',100,'supabase','ucat-images','fixture/unrelated.png');
INSERT INTO public.question_stems_files(question_stem_id,file_id)
SELECT id,'a5980000-0000-4000-8000-000000000151' FROM trainer_image_fixture;
UPDATE public.question_stems SET stem_text='{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Read the clinical passage."}]},{"type":"image","attrs":{"fileId":"a5980000-0000-4000-8000-000000000151","src":"https://invalid.example/old-signed-url"}}]}'::jsonb WHERE id=(SELECT id FROM trainer_image_fixture);
INSERT INTO public.ucat_skill_trainer_items(id,skill_trainer_id,source_question_stem_id,content,is_active,approval_status,approved_at)
SELECT 'b1000001-0000-4000-8000-000000000071','a1000001-0000-4000-8000-000000000002',id,
'{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Read the clinical passage."}]},{"type":"image","attrs":{"fileId":"a5980000-0000-4000-8000-000000000151","src":"https://invalid.example/old-signed-url"}}]},"concept":"clinical","occurrences":[{"start":9,"end":17}]}'::jsonb,true,'approved',now() FROM trainer_image_fixture;
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000151',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at + interval '390 days',end_at + interval '390 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000151','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000151');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000151','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id,trainer_item_ids) VALUES
('a5980000-0000-4000-8000-000000000152','a5980000-0000-4000-8000-000000000151',0,'skill-trainer','a1000001-0000-4000-8000-000000000002',ARRAY['b1000001-0000-4000-8000-000000000071'::uuid]);
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000152' WHERE session_id='a5980000-0000-4000-8000-000000000151';
COMMIT;

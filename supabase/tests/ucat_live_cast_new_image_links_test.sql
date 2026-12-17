BEGIN;
SELECT no_plan();
INSERT INTO public.staff_subjects(staff_id,subject_id) SELECT '00000000-0000-0000-0000-000000000010',id FROM public.subjects WHERE name='UCAT' ON CONFLICT DO NOTHING;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}',true);
CREATE TEMP TABLE cast_image_fresh AS SELECT
 public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000171','lesson','{"filename":"passage.png","mimetype":"image/png","size_bytes":100,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/passage.png","created_by":"00000000-0000-0000-0000-000000000010"}'::jsonb) AS lesson_file,
 public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000172','trainer','{"filename":"trainer.png","mimetype":"image/png","size_bytes":100,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/trainer.png","created_by":"00000000-0000-0000-0000-000000000010"}'::jsonb) AS trainer_file;
INSERT INTO public.files(id,filename,mimetype,size_bytes,storage_provider,bucket,storage_path,created_by) VALUES ('a5980000-0000-4000-8000-000000000173','legacy.png','image/png',100,'supabase','ucat-images','temp/legacy.png','00000000-0000-0000-0000-000000000010');
CREATE TEMP TABLE cast_image_docs AS SELECT
 jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','image','attrs',jsonb_build_object('fileId',lesson_file)))) AS lesson_doc,
 jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','image','attrs',jsonb_build_object('fileId',trainer_file)))) AS trainer_doc,
 jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','image','attrs',jsonb_build_object('fileId','a5980000-0000-4000-8000-000000000173')))) AS legacy_doc FROM cast_image_fresh;
SELECT public.tutor_ucat_replace_learning_module_blocks_with_live_images('f2000000-0000-4000-8000-000000000001',jsonb_build_array(
 jsonb_build_object('block_type','text','index',0,'live_image_draft_id','a5980000-0000-4000-8000-000000000171','content',jsonb_build_object('body',(SELECT lesson_doc FROM cast_image_docs))),
 jsonb_build_object('block_type','text','index',1,'live_image_draft_id','a5980000-0000-4000-8000-000000000174','content',jsonb_build_object('body',(SELECT legacy_doc FROM cast_image_docs))),
 jsonb_build_object('block_type','text','index',2,'live_image_draft_id','a5980000-0000-4000-8000-000000000175','content',jsonb_build_object('body',(SELECT lesson_doc FROM cast_image_docs)))));
CREATE TEMP TABLE cast_image_trainer AS SELECT public.tutor_ucat_upsert_skill_trainer_item_with_live_images(NULL,'a1000001-0000-4000-8000-000000000002',jsonb_build_object('passage',(SELECT trainer_doc FROM cast_image_docs),'concept','clinical'),NULL,true,'a5980000-0000-4000-8000-000000000172') AS id;
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status) SELECT 'a5980000-0000-4000-8000-000000000176',class_id,(SELECT id FROM public.subjects WHERE name='UCAT'),type,start_at+interval '300 days',end_at+interval '300 days','ACTIVE' FROM public.sessions WHERE id='50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000176','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000176');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000176','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id,trainer_item_ids) VALUES
 ('a5980000-0000-4000-8000-000000000177','a5980000-0000-4000-8000-000000000176',0,'learning-module','f2000000-0000-4000-8000-000000000001',ARRAY[]::uuid[]),
 ('a5980000-0000-4000-8000-000000000178','a5980000-0000-4000-8000-000000000176',1,'skill-trainer','a1000001-0000-4000-8000-000000000002',ARRAY[(SELECT id FROM cast_image_trainer)]);
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000177',revision=1 WHERE session_id='a5980000-0000-4000-8000-000000000176';
SELECT is(public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176','a5980000-0000-4000-8000-000000000177',(SELECT id FROM public.ucat_learning_module_blocks WHERE learning_module_id='f2000000-0000-4000-8000-000000000001' AND index=0 AND deleted_at IS NULL)),1::bigint,'DEV-598: a newly uploaded and saved Lesson image can be selected');
SELECT is(public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176',1),jsonb_build_array(jsonb_build_object('fileId',(SELECT lesson_file FROM cast_image_fresh),'path','temp/passage.png')),'DEV-598: the Lesson generation resolves only its verified image');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176','a5980000-0000-4000-8000-000000000177',(SELECT id FROM public.ucat_learning_module_blocks WHERE learning_module_id='f2000000-0000-4000-8000-000000000001' AND index=1 AND deleted_at IS NULL))$$,'PT409','Lesson content unavailable','DEV-598: a saved legacy image is unavailable to cast');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176','a5980000-0000-4000-8000-000000000177',(SELECT id FROM public.ucat_learning_module_blocks WHERE learning_module_id='f2000000-0000-4000-8000-000000000001' AND index=2 AND deleted_at IS NULL))$$,'PT409','Lesson content unavailable','DEV-598: a copied image is not authorized by another placement');
UPDATE public.files SET storage_path='temp/replaced.png' WHERE id=(SELECT lesson_file FROM cast_image_fresh);
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176',1)$$,'PT409','Cast is no longer current','DEV-598: changed file metadata invalidates the selected generation');
UPDATE public.files SET storage_path='temp/passage.png' WHERE id=(SELECT lesson_file FROM cast_image_fresh);
DELETE FROM public.ucat_live_authored_image_links WHERE source_kind='lesson' AND file_id=(SELECT lesson_file FROM cast_image_fresh);
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176',1)$$,'PT409','Lesson content unavailable','DEV-598: removing the link stops fresh Lesson resolution');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000178',revision=2 WHERE session_id='a5980000-0000-4000-8000-000000000176';
SELECT is(public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176','a5980000-0000-4000-8000-000000000178',NULL,(SELECT id FROM cast_image_trainer)),2::bigint,'DEV-598: a newly uploaded and saved trainer image can be selected');
SELECT is(public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176',2),jsonb_build_array(jsonb_build_object('fileId',(SELECT trainer_file FROM cast_image_fresh),'path','temp/trainer.png')),'DEV-598: the trainer generation resolves its verified image');
DELETE FROM public.ucat_live_authored_image_links WHERE source_kind='trainer' AND file_id=(SELECT trainer_file FROM cast_image_fresh);
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000176',2)$$,'PT409','Trainer image unavailable','DEV-598: removing the trainer link stops fresh resolution');
SELECT * FROM finish();
ROLLBACK;

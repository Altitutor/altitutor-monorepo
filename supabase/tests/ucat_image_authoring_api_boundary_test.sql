BEGIN;
SELECT no_plan();
INSERT INTO public.staff_subjects(staff_id,subject_id) SELECT '00000000-0000-0000-0000-000000000010',id FROM public.subjects WHERE name='UCAT' ON CONFLICT DO NOTHING;
CREATE TEMP TABLE boundary_image AS SELECT
 public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000191','lesson','{"filename":"passage.png","mimetype":"image/png","size_bytes":100,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/boundary-lesson.png","created_by":"00000000-0000-0000-0000-000000000010"}'::jsonb) AS lesson,
 public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000192','trainer','{"filename":"trainer.png","mimetype":"image/png","size_bytes":100,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/boundary-trainer.png","created_by":"00000000-0000-0000-0000-000000000010"}'::jsonb) AS trainer,
 public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000191','lesson','{"filename":"other.png","mimetype":"image/png","size_bytes":100,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/boundary-other.png","created_by":"00000000-0000-0000-0000-000000000011"}'::jsonb) AS other;
GRANT SELECT ON boundary_image TO service_role;
SELECT ok(NOT has_function_privilege('authenticated','public.tutor_ucat_replace_learning_module_blocks(uuid,jsonb)','EXECUTE'),'DEV-598: authenticated callers cannot directly replace blocks');
SELECT ok(NOT has_function_privilege('authenticated','public.tutor_ucat_replace_learning_module_blocks_with_live_images(uuid,jsonb)','EXECUTE'),'DEV-598: authenticated callers cannot directly claim lesson images');
SELECT ok(NOT has_function_privilege('authenticated','public.tutor_ucat_upsert_skill_trainer_item(uuid,uuid,jsonb,uuid,boolean)','EXECUTE'),'DEV-598: authenticated callers cannot directly save trainer items');
SELECT ok(NOT has_function_privilege('authenticated','public.tutor_ucat_upsert_skill_trainer_item_with_live_images(uuid,uuid,jsonb,uuid,boolean,uuid)','EXECUTE'),'DEV-598: authenticated callers cannot directly claim trainer images');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_api_replace_learning_module_blocks(uuid,uuid,jsonb,boolean)','EXECUTE') AND NOT has_function_privilege('anon','public.ucat_api_replace_learning_module_blocks(uuid,uuid,jsonb,boolean)','EXECUTE'),'DEV-598: the lesson API function is not client callable');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_api_upsert_skill_trainer_item(uuid,uuid,uuid,jsonb,uuid,boolean,boolean,uuid)','EXECUTE') AND NOT has_function_privilege('anon','public.ucat_api_upsert_skill_trainer_item(uuid,uuid,uuid,jsonb,uuid,boolean,boolean,uuid)','EXECUTE'),'DEV-598: the trainer API function is not client callable');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.tutor_ucat_replace_learning_module_blocks('f2000000-0000-4000-8000-000000000001','[]')$$,'42501',NULL,'DEV-598: direct authenticated block writes are denied');
SELECT throws_ok($$SELECT public.ucat_api_upsert_skill_trainer_item('00000000-0000-0000-0000-000000000010',NULL,'a1000001-0000-4000-8000-000000000002','{}',NULL,true,false,NULL)$$,'42501',NULL,'DEV-598: authenticated clients cannot impersonate an API actor');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000011","role":"service_role"}',true);
SELECT throws_ok($$SELECT public.ucat_api_replace_learning_module_blocks('00000000-0000-0000-0000-000000000099','f2000000-0000-4000-8000-000000000001','[]',false)$$,'42501','forbidden','DEV-598: a non-tutor actor cannot write through the lesson API function');
SELECT throws_ok($$SELECT public.ucat_api_upsert_skill_trainer_item('00000000-0000-0000-0000-000000000099',NULL,'a1000001-0000-4000-8000-000000000002','{}',NULL,true,false,NULL)$$,'42501','forbidden','DEV-598: a non-tutor actor cannot write through the trainer API function');
SELECT lives_ok($$SELECT public.ucat_api_replace_learning_module_blocks('00000000-0000-0000-0000-000000000010','f2000000-0000-4000-8000-000000000001',jsonb_build_array(jsonb_build_object('block_type','text','index',0,'live_image_draft_id','a5980000-0000-4000-8000-000000000191','content',jsonb_build_object('body',jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','image','attrs',jsonb_build_object('fileId',(SELECT lesson FROM boundary_image))),jsonb_build_object('type','image','attrs',jsonb_build_object('fileId',(SELECT other FROM boundary_image)))))))),true)$$,'DEV-598: an authorized tutor saves a lesson with images through the API function');
SELECT is(current_setting('request.jwt.claim.sub',true),'00000000-0000-0000-0000-000000000011','DEV-598: successful writes restore the previous caller identity');
SELECT lives_ok($$SELECT public.ucat_api_upsert_skill_trainer_item('00000000-0000-0000-0000-000000000010',NULL,'a1000001-0000-4000-8000-000000000002',jsonb_build_object('passage',jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','image','attrs',jsonb_build_object('fileId',(SELECT trainer FROM boundary_image))))),'concept','clinical'),NULL,true,true,'a5980000-0000-4000-8000-000000000192')$$,'DEV-598: an authorized tutor saves a trainer image through the API function');
SELECT lives_ok($$SELECT public.ucat_api_upsert_skill_trainer_item('00000000-0000-0000-0000-000000000010',NULL,'a1000001-0000-4000-8000-000000000002','{"concept":"clinical"}',NULL,true,false,NULL)$$,'DEV-598: an authorized tutor can save without an image draft');
SELECT throws_ok($$SELECT public.ucat_api_replace_learning_module_blocks('00000000-0000-0000-0000-000000000010','f2000000-0000-4000-8000-000000000001','{}',false)$$,'P0001','learning_module_blocks_must_be_array','DEV-598: invalid lesson input retains the existing check');
SELECT is(current_setting('request.jwt.claim.sub',true),'00000000-0000-0000-0000-000000000011','DEV-598: failed writes restore the previous caller identity');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.ucat_live_authored_image_links WHERE source_kind='lesson' AND file_id=(SELECT lesson FROM boundary_image)),1::bigint,'DEV-598: the tutor-owned lesson image is linked');
SELECT is((SELECT count(*) FROM public.ucat_live_authored_image_links WHERE source_kind='lesson' AND file_id=(SELECT other FROM boundary_image)),0::bigint,'DEV-598: another tutor’s image is not linked');
SELECT is((SELECT count(*) FROM public.ucat_live_authored_image_links WHERE source_kind='trainer' AND file_id=(SELECT trainer FROM boundary_image)),1::bigint,'DEV-598: the tutor-owned trainer image is linked');
SELECT is((SELECT count(*) FROM public.ucat_skill_trainer_items WHERE created_by='00000000-0000-0000-0000-000000000010' AND content->>'concept'='clinical'),2::bigint,'DEV-598: trainer writes retain the verified tutor as author');
SELECT * FROM finish();
ROLLBACK;

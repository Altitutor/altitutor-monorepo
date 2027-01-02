BEGIN;
SELECT no_plan();
CREATE TEMP TABLE live_image_receipt_fixture AS
SELECT public.ucat_register_live_image_upload(
  '00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000161','lesson',
  '{"filename":"passage.png","mimetype":"image/png","size_bytes":1024,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/00000000-0000-0000-0000-000000000010/passage.png","metadata":{"source":"ucat-images"},"created_by":"00000000-0000-0000-0000-000000000010"}'::jsonb
) AS file_id;
SELECT is((SELECT count(*) FROM public.ucat_live_image_upload_receipts receipt JOIN live_image_receipt_fixture fixture ON fixture.file_id=receipt.file_id WHERE receipt.uploader_id='00000000-0000-0000-0000-000000000010' AND receipt.draft_id='a5980000-0000-4000-8000-000000000161' AND receipt.source_kind='lesson' AND receipt.claimed_source_id IS NULL),1::bigint,'DEV-598: a new image has an uploader- and draft-bound receipt');
SELECT is((SELECT count(*) FROM public.files file JOIN live_image_receipt_fixture fixture ON fixture.file_id=file.id WHERE file.created_by='00000000-0000-0000-0000-000000000010' AND file.bucket='ucat-images' AND file.storage_path='temp/00000000-0000-0000-0000-000000000010/passage.png'),1::bigint,'DEV-598: the canonical file and receipt are created together');
SELECT throws_ok($$SELECT public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000161','lesson','{"filename":"bad.png","mimetype":"image/png","size_bytes":20,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/bad.png","created_by":"00000000-0000-0000-0000-000000000011"}'::jsonb)$$,'22023','Image upload unavailable','DEV-598: a mismatched uploader cannot receive a receipt');
SELECT throws_ok($$SELECT public.ucat_register_live_image_upload('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000161','lesson','{"filename":"bad.pdf","mimetype":"application/pdf","size_bytes":20,"storage_provider":"supabase","bucket":"ucat-images","storage_path":"temp/bad.pdf","created_by":"00000000-0000-0000-0000-000000000010"}'::jsonb)$$,'22023','Image upload unavailable','DEV-598: non-image files cannot receive image receipts');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_register_live_image_upload(uuid,uuid,text,jsonb)','EXECUTE'),'DEV-598: a client cannot mint its own upload receipt');
SELECT * FROM finish();
ROLLBACK;

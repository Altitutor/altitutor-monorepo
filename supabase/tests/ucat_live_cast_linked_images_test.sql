BEGIN;
SELECT plan(12);

CREATE TEMP TABLE cast_fixture AS
SELECT question.id AS question_id, stem.id AS stem_id
FROM public.ucat_questions question
JOIN public.question_stems stem ON stem.id = question.question_stem_id
WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL)
ORDER BY question.id LIMIT 1;

UPDATE public.question_stems SET stem_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Every clinician has completed safety training."}]}]}'::jsonb WHERE id = (SELECT stem_id FROM cast_fixture);
UPDATE public.ucat_questions SET question_text = '{"type":"doc","attrs":{"text":"PRIVATE ATTR"},"content":[{"type":"paragraph","content":[{"type":"text","text":"Which conclusion follows?","marks":[{"type":"bold"}]}]},{"type":"inlineMath","attrs":{"latex":"x+1","private":"PRIVATE MATH"}},{"type":"image","attrs":{"src":"https://example.com/diagram.png","alt":"Diagram","private":"PRIVATE IMAGE"}}]}'::jsonb,
  answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE EXPLANATION"}]}'::jsonb WHERE id = (SELECT question_id FROM cast_fixture);
UPDATE public.question_answer_options SET answer_text = '{"type":"doc","content":[{"type":"text","text":"Every clinician is trained."}]}'::jsonb,
  answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE OPTION"}]}'::jsonb WHERE question_id = (SELECT question_id FROM cast_fixture);

INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000022', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type,
  start_at + interval '200 days', end_at + interval '200 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000022');
INSERT INTO public.ucat_live_session_blocks (id, session_id, position, resource_kind, resource_id)
SELECT 'a5980000-0000-4000-8000-000000000023', 'a5980000-0000-4000-8000-000000000022', 0, 'question', question_id FROM cast_fixture;
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000023' WHERE session_id = 'a5980000-0000-4000-8000-000000000022';
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');

INSERT INTO public.files (id,filename,mimetype,size_bytes,storage_provider,bucket,storage_path) VALUES
('a5980000-0000-4000-8000-000000000025','projected.png','image/png',100,'supabase','ucat-images','local-cast/projected.png'),
('a5980000-0000-4000-8000-000000000026','explanation.png','image/png',100,'supabase','ucat-images','local-cast/explanation.png');
UPDATE public.ucat_questions SET question_text=jsonb_set(question_text,'{content,2,attrs,fileId}',to_jsonb('a5980000-0000-4000-8000-000000000025'::text),true) WHERE id=(SELECT question_id FROM cast_fixture);
INSERT INTO public.questions_files (question_id,file_id) SELECT question_id,'a5980000-0000-4000-8000-000000000025' FROM cast_fixture;
INSERT INTO public.answer_option_files (answer_option_id,file_id,usage) SELECT id,'a5980000-0000-4000-8000-000000000026','option_explanation' FROM public.question_answer_options WHERE question_id=(SELECT question_id FROM cast_fixture) AND deleted_at IS NULL ORDER BY index,id LIMIT 1;
CREATE TEMP TABLE original_cast_option AS SELECT id, answer_text FROM public.question_answer_options WHERE question_id=(SELECT question_id FROM cast_fixture) AND deleted_at IS NULL ORDER BY index,id LIMIT 1;
CREATE FUNCTION pg_temp.recast_image_fixture() RETURNS bigint LANGUAGE sql AS $$ SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023',(SELECT question_id FROM cast_fixture)) $$;
SELECT pg_temp.recast_image_fixture();


SELECT is(public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022')), '[{"fileId":"a5980000-0000-4000-8000-000000000025","path":"local-cast/projected.png"}]'::jsonb,'DEV-598: only the linked projected image is returned');
SELECT ok(position('explanation.png' in public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))::text)=0,'DEV-598: explanation-only image is excluded');
UPDATE public.ucat_questions SET question_text=jsonb_set(question_text,'{content,2,attrs,fileId}',to_jsonb('a5980000-0000-4000-8000-000000000026'::text)) WHERE id=(SELECT question_id FROM cast_fixture);
SELECT pg_temp.recast_image_fixture();
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast image reference is unavailable','DEV-598: a different unlinked image cannot be resolved');
UPDATE public.ucat_questions SET question_text=jsonb_set(question_text,'{content,2,attrs,fileId}',to_jsonb('a5980000-0000-4000-8000-000000000025'::text)) WHERE id=(SELECT question_id FROM cast_fixture);
UPDATE public.question_answer_options SET answer_text='{"type":"doc","content":[{"type":"image","attrs":{"fileId":"a5980000-0000-4000-8000-000000000026"}}]}'::jsonb WHERE id=(SELECT id FROM original_cast_option);
SELECT pg_temp.recast_image_fixture();
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast image reference is unavailable','DEV-598: an explanation-only option image cannot be resolved as option text');
UPDATE public.question_answer_options SET answer_text=(SELECT answer_text FROM original_cast_option) WHERE id=(SELECT id FROM original_cast_option);
SELECT pg_temp.recast_image_fixture();
SELECT is(jsonb_array_length(public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))),1,'DEV-598: removing an unapproved option reference restores only the projected image');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'42501','Not present in this UCAT session','DEV-598: unrelated tutor cannot resolve images');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation + 1 FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast is no longer current','DEV-598: stale generation cannot resolve images');
DELETE FROM public.questions_files WHERE file_id='a5980000-0000-4000-8000-000000000025';
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast image reference is unavailable','DEV-598: a missing link fails closed');
INSERT INTO public.questions_files (question_id,file_id) SELECT question_id,'a5980000-0000-4000-8000-000000000025' FROM cast_fixture;
UPDATE public.files SET deleted_at=now() WHERE id='a5980000-0000-4000-8000-000000000025';
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast image reference is unavailable','DEV-598: a deleted file fails closed');
UPDATE public.files SET deleted_at=NULL,bucket='other' WHERE id='a5980000-0000-4000-8000-000000000025';
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast image reference is unavailable','DEV-598: a different bucket fails closed');
UPDATE public.files SET bucket='ucat-images' WHERE id='a5980000-0000-4000-8000-000000000025';
UPDATE public.ucat_questions SET question_text=question_text #- '{content,2,attrs,fileId}' WHERE id=(SELECT question_id FROM cast_fixture);
SELECT pg_temp.recast_image_fixture();
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_assets('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',(SELECT generation FROM public.ucat_live_cast_state WHERE session_id='a5980000-0000-4000-8000-000000000022'))$$,'PT409','Cast image reference is unavailable','DEV-598: URL-only legacy images are not signed');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_presenter_assets(uuid,uuid,bigint)','EXECUTE') AND (SELECT relrowsecurity FROM pg_class WHERE oid='public.ucat_live_cast_question'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ucat_live_cast_question'),'DEV-598: browser roles cannot directly access cast asset authorization');
SELECT * FROM finish();
ROLLBACK;

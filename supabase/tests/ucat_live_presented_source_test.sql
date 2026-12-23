BEGIN;
SELECT no_plan();
CREATE TEMP TABLE display_fixture AS
SELECT sets.id AS set_id, question.id AS question_id, question.question_stem_id AS stem_id
FROM public.question_sets sets JOIN public.question_stems_question_sets member ON member.question_set_id = sets.id
JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id AND question.deleted_at IS NULL
JOIN public.question_stems stem ON stem.id = question.question_stem_id AND stem.deleted_at IS NULL
WHERE sets.status = 'published' AND sets.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL)
ORDER BY sets.id, member.index, question.index, question.id LIMIT 1;
UPDATE public.ucat_questions SET answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE EXPLANATION"}]}'::jsonb WHERE id = (SELECT question_id FROM display_fixture);
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000031', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type, start_at + interval '240 days', end_at + interval '240 days', 'ACTIVE' FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000031','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000031');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000031','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id)
SELECT 'a5980000-0000-4000-8000-000000000032','a5980000-0000-4000-8000-000000000031',0,'question',question_id FROM display_fixture;
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id)
SELECT 'a5980000-0000-4000-8000-000000000033','a5980000-0000-4000-8000-000000000031',1,'stem',stem_id FROM display_fixture;
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id)
SELECT 'a5980000-0000-4000-8000-000000000034','a5980000-0000-4000-8000-000000000031',2,'set',set_id FROM display_fixture;
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000032' WHERE session_id = 'a5980000-0000-4000-8000-000000000031';
SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031','a5980000-0000-4000-8000-000000000032',(SELECT question_id FROM display_fixture));
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',1)->>'questionId',(SELECT question_id::text FROM display_fixture),'DEV-598: the direct-question source comes from server-owned selection');
SELECT ok(position('PRIVATE EXPLANATION' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',1)::text)=0 AND position('answerKeyValue' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',1)::text)=0,'DEV-598: source projection excludes explanations and answer keys');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',1)->'optionIds', (SELECT jsonb_agg(to_jsonb(option.id) ORDER BY option.index, option.id) FROM public.question_answer_options option WHERE option.question_id = (SELECT question_id FROM display_fixture) AND option.deleted_at IS NULL), 'DEV-598: stable option regions follow the projected option order');
CREATE TEMP TABLE original_display_content AS SELECT question_text FROM public.ucat_questions WHERE id=(SELECT question_id FROM display_fixture);
UPDATE public.ucat_questions SET question_text='{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"A revised question."}]}]}'::jsonb WHERE id=(SELECT question_id FROM display_fixture);
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',1)$$,'PT409','Cast is no longer current','DEV-598: changing the presented question content revokes its old projection');
UPDATE public.ucat_questions SET question_text=(SELECT question_text FROM original_display_content) WHERE id=(SELECT question_id FROM display_fixture);
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000033',revision=revision+1 WHERE session_id='a5980000-0000-4000-8000-000000000031';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',1)$$,'PT409','Cast is no longer current','DEV-598: changing blocks invalidates the prior source');
SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031','a5980000-0000-4000-8000-000000000033',(SELECT question_id FROM display_fixture));
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',2)->>'blockId','a5980000-0000-4000-8000-000000000033','DEV-598: the stem source names the current block');
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000034',revision=revision+1 WHERE session_id='a5980000-0000-4000-8000-000000000031';
SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031','a5980000-0000-4000-8000-000000000034',(SELECT question_id FROM display_fixture));
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',3)->>'questionId',(SELECT question_id::text FROM display_fixture),'DEV-598: a member question is resolved from the active set');
SELECT throws_ok($$SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031','a5980000-0000-4000-8000-000000000034',(SELECT question.id FROM public.ucat_questions question WHERE question.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.question_stems_question_sets member WHERE member.question_set_id=(SELECT set_id FROM display_fixture) AND member.question_stem_id=question.question_stem_id) ORDER BY question.id LIMIT 1))$$,'22023','Question is not in this block','DEV-598: a question outside the set is rejected');
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000011','a5980000-0000-4000-8000-000000000031',3)$$,'42501','Not present in this UCAT session','DEV-598: an unassigned tutor cannot read the source');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_presented_source(uuid,uuid,bigint)','EXECUTE'),'DEV-598: source reads remain service-only');
CREATE TEMP TABLE next_display_question AS SELECT question.id FROM public.question_stems_question_sets member JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id AND question.deleted_at IS NULL JOIN public.question_stems stem ON stem.id = question.question_stem_id AND stem.deleted_at IS NULL WHERE member.question_set_id = (SELECT set_id FROM display_fixture) AND question.id <> (SELECT question_id FROM display_fixture) ORDER BY member.index, question.index, question.id LIMIT 1;
SELECT is((SELECT count(*) FROM next_display_question),1::bigint,'DEV-598: the set fixture has another question');
SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031','a5980000-0000-4000-8000-000000000034',(SELECT id FROM next_display_question));
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',3)$$,'PT409','Cast is no longer current','DEV-598: selecting another set question invalidates the previous source');
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',4)->>'questionId',(SELECT id::text FROM next_display_question),'DEV-598: the new source identifies the newly presented question');
DELETE FROM public.question_stems_question_sets WHERE question_set_id=(SELECT set_id FROM display_fixture) AND question_stem_id=(SELECT question_stem_id FROM public.ucat_questions WHERE id=(SELECT id FROM next_display_question));
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000031',4)$$,'PT409','Cast is no longer current','DEV-598: removing the selected question from the set revokes the source');
SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT no_plan();
CREATE TEMP TABLE mock_source_fixture AS
SELECT mock.id AS mock_id, question.id AS question_id
FROM public.ucat_mocks mock JOIN public.question_sets set_item ON set_item.mock_id = mock.id AND set_item.deleted_at IS NULL
JOIN public.question_stems_question_sets member ON member.question_set_id = set_item.id
JOIN public.question_stems stem ON stem.id = member.question_stem_id AND stem.deleted_at IS NULL
JOIN public.ucat_questions question ON question.question_stem_id = stem.id AND question.deleted_at IS NULL
WHERE mock.status = 'published' AND mock.deleted_at IS NULL
ORDER BY mock.id, set_item.id, member.index, question.index, question.id LIMIT 1;
INSERT INTO public.sessions(id,class_id,subject_id,type,start_at,end_at,status)
SELECT 'a5980000-0000-4000-8000-000000000041', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type, start_at + interval '250 days', end_at + interval '250 days', 'ACTIVE' FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES ('a5980000-0000-4000-8000-000000000041','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
INSERT INTO public.ucat_live_sessions(session_id) VALUES ('a5980000-0000-4000-8000-000000000041');
INSERT INTO public.ucat_live_session_presence(session_id,staff_id) VALUES ('a5980000-0000-4000-8000-000000000041','00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id)
SELECT 'a5980000-0000-4000-8000-000000000042','a5980000-0000-4000-8000-000000000041',0,'mock',mock_id FROM mock_source_fixture;
UPDATE public.ucat_live_sessions SET active_block_id='a5980000-0000-4000-8000-000000000042' WHERE session_id='a5980000-0000-4000-8000-000000000041';
SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000041','a5980000-0000-4000-8000-000000000042',(SELECT question_id FROM mock_source_fixture));
SELECT is(public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000041',1)->>'questionId',(SELECT question_id::text FROM mock_source_fixture),'DEV-598: the source identifies a question in the active mock');
SELECT ok(position('answerKeyValue' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000041',1)::text)=0 AND position('answerExplanation' in public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000041',1)::text)=0,'DEV-598: the mock source does not expose answer keys or explanations');
SELECT throws_ok($$SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000041','a5980000-0000-4000-8000-000000000042',(SELECT question.id FROM public.ucat_questions question WHERE question.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.question_stems_question_sets member JOIN public.question_sets set_item ON set_item.id=member.question_set_id AND set_item.deleted_at IS NULL WHERE set_item.mock_id=(SELECT mock_id FROM mock_source_fixture) AND member.question_stem_id=question.question_stem_id) ORDER BY question.id LIMIT 1))$$,'22023','Question is not in this block','DEV-598: a question outside the active mock cannot be presented');
UPDATE public.ucat_live_sessions SET ended_at=now() WHERE session_id='a5980000-0000-4000-8000-000000000041';
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000041',1)$$,'PT409','Session call unavailable','DEV-598: ending the session revokes the mock source');
SELECT * FROM finish();
ROLLBACK;

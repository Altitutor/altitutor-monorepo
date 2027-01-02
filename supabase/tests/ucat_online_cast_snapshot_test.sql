BEGIN;
SELECT plan(34);
UPDATE public.ucat_online_cast_configuration SET enabled = true WHERE singleton;

CREATE TEMP TABLE online_cast_question AS
SELECT question.id AS question_id, stem.id AS stem_id
FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.question_answer_options option WHERE option.question_id = question.id AND option.deleted_at IS NULL)
ORDER BY question.id LIMIT 1;
UPDATE public.question_stems SET stem_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Every clinician has completed safety training."}]}]}'::jsonb WHERE id = (SELECT stem_id FROM online_cast_question);
UPDATE public.ucat_questions SET question_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Which conclusion follows?"}]}]}', answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE EXPLANATION"}]}'::jsonb WHERE id = (SELECT question_id FROM online_cast_question);
UPDATE public.question_answer_options SET answer_text = '{"type":"doc","content":[{"type":"text","text":"Every clinician is trained."}]}', answer_explanation = '{"type":"doc","content":[{"type":"text","text":"PRIVATE OPTION EXPLANATION"}]}'::jsonb WHERE question_id = (SELECT question_id FROM online_cast_question);
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000072', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type,
  start_at + interval '220 days', end_at + interval '220 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000072', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000072');
INSERT INTO public.ucat_live_session_delivery (session_id, online) VALUES ('a5980000-0000-4000-8000-000000000072', true);
INSERT INTO public.ucat_live_session_blocks (id, session_id, position, resource_kind, resource_id)
SELECT 'a5980000-0000-4000-8000-000000000073', 'a5980000-0000-4000-8000-000000000072', 0, 'question', question_id FROM online_cast_question;
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000073' WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000072', '10000000-0000-0000-0000-000000000001');
UPDATE public.students SET ucat_signup_completed_at = now() WHERE id = '10000000-0000-0000-0000-000000000001';

SELECT is(public.ucat_online_cast_rich_without_images('{"type":"doc","content":[{"type":"image","attrs":{"src":"https://example.com/unlinked.png","fileId":"a5980000-0000-4000-8000-000000000099"}}]}'::jsonb), '{"type":"doc","content":[{"type":"text","text":"[Image unavailable]"}]}'::jsonb, 'DEV-598: online rich output never carries unverified image URLs');
SELECT is(public.ucat_online_cast_rich_without_images('{"type":"doc","content":[{"type":"text","text":"Clinician","marks":[{"type":"bold"}]}]}'::jsonb), '{"type":"doc","content":[{"type":"text","text":"Clinician","marks":[{"type":"bold"}]}]}'::jsonb, 'DEV-598: answer-free text formatting survives the shared rich projection');
SELECT ok(to_regprocedure('public.ucat_online_cast_student_snapshot(uuid,uuid)') IS NOT NULL, 'DEV-598: an online cast snapshot boundary exists');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'waiting', 'DEV-598: an eligible student sees waiting before a tutor selection');
SELECT is(public.ucat_online_cast_present_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question)), 1::bigint, 'DEV-598: the present assigned tutor selects a question in the active block');
CREATE TEMP TABLE online_cast_snapshot AS SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072') AS value;
SELECT is((SELECT value->'content'->>'prompt' FROM online_cast_snapshot), 'Which conclusion follows?', 'DEV-598: the student snapshot contains the selected question');
SELECT is((SELECT value->'content'->>'stem' FROM online_cast_snapshot), 'Every clinician has completed safety training.', 'DEV-598: the student snapshot contains the selected stem');
SELECT is((SELECT value->'content'->'options'->>0 FROM online_cast_snapshot), 'Every clinician is trained.', 'DEV-598: the student snapshot contains option text');
SELECT ok((SELECT value::text NOT LIKE '%PRIVATE%' AND value::text NOT LIKE '%correct%' AND value::text NOT LIKE '%explanation%' FROM online_cast_snapshot), 'DEV-598: the student snapshot excludes answers, explanations and correctness');
SELECT lives_ok($$SELECT public.ucat_online_cast_write_ink('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question), 1,
  jsonb_build_array(jsonb_build_object('region', 'option:' || (SELECT id::text FROM public.question_answer_options WHERE question_id = (SELECT question_id FROM online_cast_question) AND deleted_at IS NULL ORDER BY "index", id LIMIT 1), 'tool', 'highlighter', 'colour', '#e11d48', 'points', '[{"x":0.2,"y":0.4}]'::jsonb)))$$, 'DEV-598: the presenter writes styled ink for a selected option');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->'ink'->'strokes'->0,
  '{"region":"option:0","tool":"highlighter","colour":"#e11d48","points":[{"x":0.2,"y":0.4}]}'::jsonb, 'DEV-598: option placement follows the server snapshot and retains ink style');
SELECT throws_ok($$SELECT public.ucat_online_cast_write_ink('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question), 1,
  '[{"region":"option:a5980000-0000-4000-8000-000000000099","tool":"pen","colour":"#2563eb","points":[{"x":0.2,"y":0.4}]}]'::jsonb)$$, '22023', NULL, 'DEV-598: an option outside the selected server snapshot cannot be written');
SELECT ok(EXISTS (SELECT 1 FROM realtime.messages WHERE topic = 'ucat-online-cast:a5980000-0000-4000-8000-000000000072' AND extension = 'broadcast' AND private AND payload::text NOT LIKE '%clinician%' AND payload::text NOT LIKE '%PRIVATE%'), 'DEV-598: selection emits a private non-sensitive invalidation');
UPDATE public.ucat_online_cast_configuration SET enabled = false WHERE singleton;
CREATE TEMP TABLE online_cast_disabled_message_count AS SELECT count(*) AS n FROM realtime.messages WHERE topic = 'ucat-online-cast:a5980000-0000-4000-8000-000000000072';
UPDATE public.ucat_online_cast_state SET ink = ink WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
SELECT is((SELECT count(*) FROM realtime.messages WHERE topic = 'ucat-online-cast:a5980000-0000-4000-8000-000000000072'), (SELECT n FROM online_cast_disabled_message_count), 'DEV-598: disabled online cast does not broadcast change hints');
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')$$, '42501', 'Online cast unavailable', 'DEV-598: disabling denies a previously authorized student snapshot');
UPDATE public.ucat_online_cast_configuration SET enabled = true WHERE singleton;
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000002', 'a5980000-0000-4000-8000-000000000072')$$, '42501', NULL, 'DEV-598: an unassigned student cannot read the snapshot');
UPDATE public.students SET ucat_signup_completed_at = NULL WHERE id = '10000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')$$, '42501', NULL, 'DEV-598: an incomplete signup cannot read the snapshot');
UPDATE public.students SET ucat_signup_completed_at = now() WHERE id = '10000000-0000-0000-0000-000000000001';
DELETE FROM public.sessions_students WHERE session_id = 'a5980000-0000-4000-8000-000000000072' AND student_id = '10000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')$$, '42501', NULL, 'DEV-598: a removed student cannot read the snapshot');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000072', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_student_presence (session_id, student_id, last_seen_at) VALUES ('a5980000-0000-4000-8000-000000000072', '10000000-0000-0000-0000-000000000001', now() - interval '36 seconds') ON CONFLICT (session_id,student_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')$$, '42501', NULL, 'DEV-598: stale presence cannot read the snapshot');
UPDATE public.ucat_live_student_presence SET last_seen_at = now() WHERE session_id = 'a5980000-0000-4000-8000-000000000072' AND student_id = '10000000-0000-0000-0000-000000000001';
UPDATE public.ucat_live_sessions SET revision = revision + 1 WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'waiting', 'DEV-598: a session revision clears the previous selection');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_online_cast_student_snapshot(uuid,uuid)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_online_cast_present_question(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: browser roles cannot impersonate actors through service-only functions');
SELECT throws_ok($$SELECT public.ucat_online_cast_present_question('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question))$$, '42501', NULL, 'DEV-598: an unassigned tutor cannot select content');
SELECT throws_ok($$SELECT public.ucat_online_cast_present_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', 'a5980000-0000-4000-8000-000000000099')$$, '22023', NULL, 'DEV-598: a question outside the active block cannot be selected');
SELECT is(public.ucat_online_cast_present_question('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000072', 'a5980000-0000-4000-8000-000000000073', (SELECT question_id FROM online_cast_question)), 2::bigint, 'DEV-598: a new selection advances the generation');
DELETE FROM public.ucat_live_session_presence WHERE session_id = 'a5980000-0000-4000-8000-000000000072' AND staff_id = '00000000-0000-0000-0000-000000000010';
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'waiting', 'DEV-598: a departing presenter clears the audience selection');
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000072', '00000000-0000-0000-0000-000000000010');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')->>'status', 'waiting', 'DEV-598: a returning presenter cannot revive their previous selection');
INSERT INTO public.ucat_skill_trainer_items(id,skill_trainer_id,content,is_active,approval_status,approved_at) VALUES
('b1000001-0000-4000-8000-000000000011','a1000001-0000-4000-8000-000000000001','{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The clinician was careful."}]}]},"keywords":[{"id":"kw1","text":"zeal","target_sentence_index":0},{"id":"kw2","text":"apple","target_sentence_index":1}]}'::jsonb,true,'approved',now()),
('b1000001-0000-4000-8000-000000000012','a1000001-0000-4000-8000-000000000001','{"passage":{"type":"doc","content":[{"type":"text","text":"Another item"}]},"keywords":[{"id":"other","text":"another","target_sentence_index":0}]}'::jsonb,true,'approved',now())
ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, is_active = EXCLUDED.is_active, approval_status = EXCLUDED.approval_status, approved_at = EXCLUDED.approved_at;
INSERT INTO public.ucat_live_session_blocks(id,session_id,position,resource_kind,resource_id,trainer_item_ids) VALUES
('a5980000-0000-4000-8000-000000000074','a5980000-0000-4000-8000-000000000072',1,'skill-trainer','a1000001-0000-4000-8000-000000000001',ARRAY['b1000001-0000-4000-8000-000000000011'::uuid,'b1000001-0000-4000-8000-000000000012'::uuid]);
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000074', revision = revision + 1 WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
CREATE TEMP TABLE online_trainer_generation AS SELECT public.ucat_online_cast_present_content('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000074','trainer','b1000001-0000-4000-8000-000000000011',NULL) AS value;
SELECT is((SELECT option_ids FROM public.ucat_online_cast_state WHERE session_id = 'a5980000-0000-4000-8000-000000000072'), '["kw2","kw1"]'::jsonb, 'DEV-598: trainer option identities are stored in the selected snapshot order');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000072')->'content'->'options', '["apple","zeal"]'::jsonb, 'DEV-598: visible trainer options use that same order');
SELECT lives_ok($$SELECT public.ucat_online_cast_write_ink('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000074','b1000001-0000-4000-8000-000000000011',(SELECT value FROM online_trainer_generation),'[{"region":"option:kw1","tool":"pen","colour":"#2563eb","points":[{"x":0.2,"y":0.4}]}]'::jsonb)$$, 'DEV-598: the tutor can annotate a selected trainer keyword');
SELECT is(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000072')->'ink'->'strokes'->0->>'region','option:1','DEV-598: trainer ink uses the selected snapshot index, not caller order');
SELECT ok(public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000072')::text NOT LIKE '%kw1%' AND public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000072')::text NOT LIKE '%target_sentence_index%', 'DEV-598: student output excludes keyword IDs and answer metadata');
SELECT throws_ok($$SELECT public.ucat_online_cast_write_ink('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000074','b1000001-0000-4000-8000-000000000011',(SELECT value FROM online_trainer_generation),'[{"region":"option:other","tool":"pen","colour":"#2563eb","points":[{"x":0.2,"y":0.4}]}]'::jsonb)$$,'22023',NULL,'DEV-598: another trainer item option is rejected');
SELECT public.ucat_online_cast_present_content('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000074','trainer','b1000001-0000-4000-8000-000000000012',NULL);
SELECT throws_ok($$SELECT public.ucat_online_cast_write_ink('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000072','a5980000-0000-4000-8000-000000000074','b1000001-0000-4000-8000-000000000011',(SELECT value FROM online_trainer_generation),'[{"region":"option:kw1","tool":"pen","colour":"#2563eb","points":[{"x":0.2,"y":0.4}]}]'::jsonb)$$,'PT409',NULL,'DEV-598: selection change rejects a stale trainer ink write');
UPDATE public.ucat_live_session_delivery SET online = false WHERE session_id = 'a5980000-0000-4000-8000-000000000072';
SELECT throws_ok($$SELECT public.ucat_online_cast_student_snapshot('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000072')$$, 'PT409', NULL, 'DEV-598: an in-person session cannot use the online snapshot');
SELECT * FROM finish();
ROLLBACK;

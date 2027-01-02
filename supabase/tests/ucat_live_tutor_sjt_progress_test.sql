BEGIN;
SELECT plan(3);

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT'), status = 'ACTIVE', calendar_tombstone_until = NULL WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001') ON CONFLICT (session_id, student_id) DO NOTHING;
DELETE FROM public.student_ucat_question_progress WHERE student_id = '10000000-0000-0000-0000-000000000001';

CREATE TEMP TABLE tutor_sjt_fixture AS
SELECT gen_random_uuid() AS stem_id, gen_random_uuid() AS question_id, category.id AS category_id, category.ucat_section_id AS section_id, response.answer_scheme, response.raw_score
FROM (VALUES ('Most/Least Appropriate', 'situational_judgement_most_least', 8::numeric), ('Most/Least Appropriate', 'situational_judgement_most_least', 6::numeric), ('How Important', 'situational_judgement_rating', 0.5::numeric)) AS response(category_name, answer_scheme, raw_score)
JOIN public.question_stem_categories category ON category.name = response.category_name
JOIN public.ucat_sections section ON section.id = category.ucat_section_id AND section.section_number = 4;

INSERT INTO public.question_stems (id, section_id, question_stem_category_id, stem_text, status, access_scope)
SELECT stem_id, section_id, category_id, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"A student considers a clinical scenario."}]}]}'::jsonb, 'published', 'public' FROM tutor_sjt_fixture;
INSERT INTO public.ucat_questions (id, question_stem_id, index, question_text, response_type, answer_scheme)
SELECT question_id, stem_id, 1, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"What should you do?"}]}]}'::jsonb,
  CASE answer_scheme WHEN 'situational_judgement_most_least' THEN 'drag_and_drop' ELSE 'multiple_choice' END::public.ucat_response_type,
  answer_scheme::public.ucat_answer_scheme FROM tutor_sjt_fixture;
INSERT INTO public.student_question_attempts (student_id, question_id, score, is_submitted)
SELECT '10000000-0000-0000-0000-000000000001', question_id, raw_score, true FROM tutor_sjt_fixture;

SELECT is((SELECT sum(progress.best_score) FROM public.student_ucat_question_progress progress JOIN tutor_sjt_fixture fixture ON fixture.question_id = progress.question_id), 14.5::numeric, 'DEV-598: underlying attempts retain raw SJT marks');
SELECT is((SELECT ARRAY[(section -> 'section' ->> 'correctScore')::numeric, (section -> 'section' ->> 'maxScore')::numeric, (section -> 'section' ->> 'percentage')::numeric]
  FROM jsonb_array_elements(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'sectionSummaries') section
  WHERE section -> 'section' ->> 'sectionNumber' = '4'), ARRAY[2.25, 3, 75]::numeric[], 'DEV-598: tutor progress normalizes SJT marks and preserves partial credit');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')$$, '42501', NULL, 'DEV-598: an unassigned tutor cannot read the progress');
SELECT * FROM finish();
ROLLBACK;

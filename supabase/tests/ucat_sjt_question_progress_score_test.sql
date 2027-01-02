BEGIN;

SELECT plan(11);

CREATE TEMP TABLE sjt_progress_fixture AS
SELECT
  gen_random_uuid() AS stem_id,
  gen_random_uuid() AS question_id,
  category.id AS category_id,
  category.ucat_section_id AS section_id,
  response.answer_scheme,
  response.raw_score
FROM (VALUES
  ('Most/Least Appropriate', 'situational_judgement_most_least', 8::NUMERIC),
  ('Most/Least Appropriate', 'situational_judgement_most_least', 6::NUMERIC),
  ('Most/Least Appropriate', 'situational_judgement_most_least', 0::NUMERIC),
  ('How Important', 'situational_judgement_rating', 0.5::NUMERIC)
) AS response(category_name, answer_scheme, raw_score)
JOIN public.question_stem_categories category ON category.name = response.category_name
JOIN public.ucat_sections section ON section.id = category.ucat_section_id
WHERE section.section_number = 4;

INSERT INTO public.question_stems (
  id, section_id, question_stem_category_id, stem_text, status, access_scope
)
SELECT stem_id, section_id, category_id,
  '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Situational Judgement progress fixture"}]}]}'::JSONB,
  'published', 'public'
FROM sjt_progress_fixture;

INSERT INTO public.ucat_questions (
  id, question_stem_id, index, question_text, response_type, answer_scheme
)
SELECT question_id, stem_id, 1,
  '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"What should you do?"}]}]}'::JSONB,
  CASE answer_scheme
    WHEN 'situational_judgement_most_least' THEN 'drag_and_drop'
    ELSE 'multiple_choice'
  END::public.ucat_response_type,
  answer_scheme::public.ucat_answer_scheme
FROM sjt_progress_fixture;

INSERT INTO public.student_online_product_relationships (student_id, product, started_at)
VALUES ('10000000-0000-0000-0000-000000000001', 'UCAT_WEB', now())
ON CONFLICT (student_id, product) DO NOTHING;

INSERT INTO public.students_online_access_manual (student_id, subject_id, notes)
SELECT '10000000-0000-0000-0000-000000000001', id, 'pgTAP SJT progress fixture'
FROM public.subjects WHERE name = 'UCAT'
ON CONFLICT (student_id, subject_id) DO NOTHING;

INSERT INTO public.student_question_attempts (student_id, question_id, score, is_submitted)
SELECT '10000000-0000-0000-0000-000000000001', question_id, raw_score, true
FROM sjt_progress_fixture;

SELECT is(
  (SELECT sum(progress.best_score) FROM public.student_ucat_question_progress progress
   JOIN sjt_progress_fixture fixture ON fixture.question_id = progress.question_id),
  14.5::NUMERIC,
  'the best-attempt projection retains the original raw marks'
);

SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', student.user_id, 'role', 'authenticated')::TEXT,
  true
)
FROM public.students student WHERE student.id = '10000000-0000-0000-0000-000000000001';

SET LOCAL ROLE authenticated;

SELECT is(
  (SELECT ARRAY[(category ->> 'correctScore')::NUMERIC, (category ->> 'maxScore')::NUMERIC]
   FROM jsonb_array_elements(
     public.get_student_ucat_section_progress_summary(4) -> 'categoryProgress'
   ) AS category WHERE category ->> 'categoryName' = 'Most/Least Appropriate'),
  ARRAY[1.75, 3]::NUMERIC[],
  'Most/Least category progress earns three-quarters for six raw marks and one point for eight'
);

SELECT is(
  ARRAY[
    (summary -> 'section' ->> 'correctScore')::NUMERIC,
    (summary -> 'section' ->> 'maxScore')::NUMERIC
  ],
  ARRAY[2.25, 4]::NUMERIC[],
  'SJT section accuracy uses the same progress-point units and keeps rating partial credit'
)
FROM (SELECT public.get_student_ucat_section_progress_summary(4) AS summary) AS result;

SELECT is(
  (SELECT ARRAY[(section ->> 'correctScore')::NUMERIC, (section ->> 'maxScore')::NUMERIC]
   FROM jsonb_array_elements(
     public.get_student_ucat_progress_summary() -> 'sectionProgress'
   ) AS section WHERE section ->> 'sectionNumber' = '4'),
  ARRAY[2.25, 4]::NUMERIC[],
  'Progress overview uses the same SJT accuracy as the section detail'
);

RESET ROLE;

CREATE TEMP TABLE live_sjt_progress_fixture AS
SELECT gen_random_uuid() AS stem_id, gen_random_uuid() AS question_id, category.id AS category_id, category.ucat_section_id AS section_id
FROM public.question_stem_categories category
JOIN public.ucat_sections section ON section.id = category.ucat_section_id
WHERE section.section_number = 4 AND category.name = 'Most/Least Appropriate';
INSERT INTO public.question_stems (id, section_id, question_stem_category_id, stem_text, status, access_scope)
SELECT stem_id, section_id, category_id, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"A student considers a clinical scenario."}]}]}'::jsonb, 'published', 'private'
FROM live_sjt_progress_fixture;
INSERT INTO public.ucat_questions (id, question_stem_id, index, question_text, response_type, answer_scheme)
SELECT question_id, stem_id, 1, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"What is the most and least appropriate response?"}]}]}'::jsonb, 'drag_and_drop', 'situational_judgement_most_least'
FROM live_sjt_progress_fixture;
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'c4660000-0000-4000-8000-000000000003', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type, start_at + interval '400 days', end_at + interval '400 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.ucat_live_sessions (session_id, started_at, ended_at)
VALUES ('c4660000-0000-4000-8000-000000000003', now() - interval '1 hour', now());
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, live_session_id, completed_at, score_points, total_points, stems_snapshot)
SELECT 'c4660000-0000-4000-8000-000000000004', '10000000-0000-0000-0000-000000000001', section_id, 'situational-judgement', 'c4660000-0000-4000-8000-000000000003', now(), 6, 8, jsonb_build_array(public.ucat_question_content_snapshot(question_id))
FROM live_sjt_progress_fixture;
INSERT INTO public.student_question_attempts (student_id, student_practice_session_id, question_id, live_session_id, is_submitted, score, content_snapshot)
SELECT '10000000-0000-0000-0000-000000000001', 'c4660000-0000-4000-8000-000000000004', question_id, 'c4660000-0000-4000-8000-000000000003', true, 6, public.ucat_question_content_snapshot(question_id)
FROM live_sjt_progress_fixture;
SET LOCAL ROLE authenticated;
SELECT is(ARRAY[(summary #>> '{section,correctScore}')::numeric, (summary #>> '{section,maxScore}')::numeric], ARRAY[3,5]::numeric[],
  'DEV-598 and DEV-466: online section progress combines fractional self-study and private live scores once')
FROM (SELECT public.get_student_ucat_section_progress_summary(4) AS summary) AS result;
SELECT is((SELECT ARRAY[(category->>'correctScore')::numeric, (category->>'maxScore')::numeric]
  FROM jsonb_array_elements(public.get_student_ucat_section_progress_summary(4)->'categoryProgress') category
  WHERE category->>'categoryName' = 'Most/Least Appropriate'), ARRAY[2.5,4]::numeric[],
  'DEV-598 and DEV-466: online category progress combines normalized Most/Least marks');
RESET ROLE;

INSERT INTO public.classes (
  id, subject_id, status, session_start_date, session_end_date, day_of_week, start_time, end_time
)
SELECT 'c4660000-0000-4000-8000-000000000001', id, 'ACTIVE',
  current_date - 5, current_date + 60, 3, '13:00', '14:00'
FROM public.subjects WHERE name = 'UCAT';

INSERT INTO public.classes_students (id, class_id, student_id, enrolled_at)
VALUES (
  'c4660000-0000-4000-8000-000000000002',
  'c4660000-0000-4000-8000-000000000001',
  '10000000-0000-0000-0000-000000000001',
  now()
);

SET LOCAL ROLE authenticated;

SELECT is(
  ARRAY[
    (summary -> 'section' ->> 'correctScore')::NUMERIC,
    (summary -> 'section' ->> 'maxScore')::NUMERIC
  ],
  ARRAY[3, 5]::NUMERIC[],
  'DEV-598 and DEV-466: in-person section progress keeps fractional self-study and private live credit'
)
FROM (SELECT public.get_student_ucat_section_progress_summary(4) AS summary) AS result;
RESET ROLE;
DELETE FROM public.classes_students WHERE id = 'c4660000-0000-4000-8000-000000000002';
DELETE FROM public.students_online_access_manual WHERE student_id = '10000000-0000-0000-0000-000000000001' AND subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT');
UPDATE public.student_online_product_relationships SET closed_at = now() WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'UCAT_WEB' AND closed_at IS NULL;
SET LOCAL ROLE authenticated;
SELECT ok(NOT public.is_ucat_student() AND NOT public.is_ucat_online_student(), 'DEV-598: the partial-credit fixture has only live-session access');
SELECT is(ARRAY[(summary #>> '{section,correctScore}')::numeric, (summary #>> '{section,maxScore}')::numeric], ARRAY[0.75,1]::numeric[],
  'DEV-598 and DEV-466: session-only fallback preserves fractional Most/Least progress')
FROM (SELECT public.get_student_ucat_section_progress_summary(4) AS summary) AS result;
SELECT is((SELECT ARRAY[(category->>'correctScore')::numeric, (category->>'maxScore')::numeric]
  FROM jsonb_array_elements(public.get_student_ucat_section_progress_summary(4)->'categoryProgress') category
  WHERE category->>'categoryName' = 'Most/Least Appropriate'), ARRAY[0.75,1]::numeric[],
  'DEV-598 and DEV-466: session-only category progress excludes unrelated self-study work');
RESET ROLE;
UPDATE public.student_practice_sessions SET completed_at = NULL, discarded_at = now() WHERE id = 'c4660000-0000-4000-8000-000000000004';
SET LOCAL ROLE authenticated;
SELECT is(public.get_student_ucat_section_progress_summary(4), NULL::jsonb,
  'DEV-598: a discarded live attempt does not grant session-only section access');

SELECT * FROM finish();
ROLLBACK;

BEGIN;

SELECT plan(5);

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
  ARRAY[2.25, 4]::NUMERIC[],
  'the section summary reports the same public SJT progress for students also enrolled in-person'
)
FROM (SELECT public.get_student_ucat_section_progress_summary(4) AS summary) AS result;

SELECT * FROM finish();
ROLLBACK;

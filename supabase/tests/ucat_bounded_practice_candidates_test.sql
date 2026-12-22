BEGIN;

SELECT plan(7);

INSERT INTO public.student_online_product_relationships (student_id, product)
VALUES ('10000000-0000-0000-0000-000000000001', 'UCAT_WEB')
ON CONFLICT (student_id, product) DO UPDATE SET closed_at = NULL;

INSERT INTO public.students_online_access_manual (student_id, subject_id)
SELECT '10000000-0000-0000-0000-000000000001', id
FROM public.subjects WHERE name = 'UCAT'
ON CONFLICT (student_id, subject_id) DO NOTHING;

CREATE TEMP TABLE practice_tag_fixture AS
SELECT
  example.stem_id::UUID AS stem_id,
  replace(example.stem_id, '-8000-', '-9000-')::UUID AS question_id,
  section.id AS section_id,
  example.tagged,
  example.access_scope::public.ucat_access_scope AS access_scope
FROM (VALUES
  ('00000000-0620-4000-8000-000000000001', false, 'public'),
  ('00000000-0620-4000-8000-000000000002', false, 'public'),
  ('00000000-0620-4000-8000-000000000003', true, 'private'),
  ('f6200000-0000-4000-8000-000000000004', true, 'public'),
  ('f6200000-0000-4000-8000-000000000005', true, 'public')
) example(stem_id, tagged, access_scope)
CROSS JOIN public.ucat_sections section
WHERE section.section_number = 3;

INSERT INTO public.question_stems (id, section_id, stem_text, status, access_scope)
SELECT stem_id, section_id, '{"type":"doc","content":[]}'::JSONB, 'published', access_scope
FROM practice_tag_fixture;

INSERT INTO public.ucat_questions (
  id, question_stem_id, index, question_text, response_type, answer_scheme
)
SELECT question_id, stem_id, 1,
  '{"type":"doc","content":[]}'::JSONB, 'multiple_choice', 'single_choice'
FROM practice_tag_fixture;

INSERT INTO public.question_tags (id, name, ucat_section_id)
SELECT 'f6200000-0000-4000-8000-000000000006',
  'DEV-620 practice candidate fixture', id
FROM public.ucat_sections WHERE section_number = 3;

INSERT INTO public.questions_question_tags (question_id, tag_id)
SELECT question_id, 'f6200000-0000-4000-8000-000000000006'
FROM practice_tag_fixture WHERE tagged;

INSERT INTO public.student_question_attempts (student_id, question_id, score, is_submitted)
SELECT '10000000-0000-0000-0000-000000000001', question_id, 1, true
FROM practice_tag_fixture;

SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', student.user_id, 'role', 'authenticated')::TEXT,
  true
)
FROM public.students student WHERE student.id = '10000000-0000-0000-0000-000000000001';

SET LOCAL ROLE authenticated;

CREATE TEMP TABLE candidate_results AS
SELECT options.label, public.get_student_ucat_practice_candidates(
  p_section_id => section.id,
  p_question_tag_ids => ARRAY['f6200000-0000-4000-8000-000000000006']::UUID[],
  p_deterministic => true,
  p_candidates_per_tier => 1,
  p_exclude_stem_ids => options.excluded,
  p_require_tag_match => options.require_tag
) AS result
FROM (VALUES
  ('legacy', false, NULL::UUID[]),
  ('tagged', true, NULL::UUID[]),
  ('excluded', true, ARRAY['f6200000-0000-4000-8000-000000000004']::UUID[])
) options(label, require_tag, excluded)
CROSS JOIN public.vstudent_ucat_sections section
WHERE section.section_number = 3;

SELECT is(
  (SELECT count(*)::INTEGER FROM candidate_results,
    jsonb_array_elements(result -> 'candidates') AS candidate
    WHERE label = 'legacy' AND (candidate ->> 'fallback_tier')::INTEGER = 3
      AND jsonb_array_length(candidate -> 'matched_tag_ids') > 0),
  0,
  'the ordinary bounded tier can omit a previously-correct tagged stem'
);

SELECT is(
  (SELECT (result ->> 'total_matching_questions')::INTEGER
    FROM candidate_results WHERE label = 'tagged'),
  2,
  'strict totals retain all eligible tagged questions and exclude a private stem'
);

SELECT is(
  (SELECT
    (result #>> '{candidates,0,id}') || ':' ||
    (result #>> '{candidates,0,fallback_tier}') || ':' ||
    jsonb_array_length(result -> 'candidates')::TEXT
    FROM candidate_results WHERE label = 'tagged'),
  'f6200000-0000-4000-8000-000000000004:3:1',
  'strict tag overlap applies before the tier cap and preserves deterministic ordering'
);

SELECT is(
  (SELECT (result ->> 'total_matching_questions')::INTEGER
    FROM candidate_results WHERE label = 'excluded'),
  1,
  'strict totals exclude the source stem'
);

SELECT is(
  (SELECT result #>> '{candidates,0,id}' FROM candidate_results WHERE label = 'excluded'),
  'f6200000-0000-4000-8000-000000000005',
  'the other tagged stem remains selectable after excluding the source'
);

SELECT is(
  (SELECT public.count_student_ucat_practice_questions(section.id)
    FROM public.vstudent_ucat_sections section WHERE section.section_number = 3),
  (SELECT (result ->> 'total_matching_questions')::INTEGER
    FROM candidate_results WHERE label = 'legacy'),
  'the existing positional RPC caller still treats tags as a preference by default'
);

RESET ROLE;

SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT public.get_student_ucat_practice_candidates(NULL::UUID)$$,
  '42501',
  NULL,
  'anonymous callers still cannot execute the candidate RPC'
);

SELECT * FROM finish();
ROLLBACK;

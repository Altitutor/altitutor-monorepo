BEGIN;
SELECT plan(19);

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT')
WHERE id = '50000000-0000-0000-0000-000000000005';

CREATE TEMP TABLE catalog_page AS
SELECT public.ucat_live_resource_catalog_page(
  '00000000-0000-0000-0000-000000000010',
  '50000000-0000-0000-0000-000000000005', 'questions', '', offset_rows, 1
) AS value, offset_rows
FROM (VALUES (0), (1)) AS page(offset_rows);

SELECT is((SELECT jsonb_array_length(value->'items') FROM catalog_page WHERE offset_rows = 0), 1,
  'DEV-686: resource search returns only the requested page size');
SELECT ok((SELECT (value->>'hasMore')::boolean FROM catalog_page WHERE offset_rows = 0),
  'DEV-686: a bounded result can indicate another page without a count');
SELECT isnt((SELECT value #>> '{items,0,id}' FROM catalog_page WHERE offset_rows = 0),
  (SELECT value #>> '{items,0,id}' FROM catalog_page WHERE offset_rows = 1),
  'DEV-686: subsequent pages advance through stable resource ordering');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM catalog_page, jsonb_array_elements(value->'items') AS item
  WHERE item->>'kind' NOT IN ('question', 'stem')
), 'DEV-686: the questions tab does not fetch other resource types');

SELECT is((
  SELECT public.ucat_live_resource_metadata(
    '00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', value->'items'
  ) #>> '{0,id}'
  FROM catalog_page WHERE offset_rows = 0
), (SELECT value #>> '{items,0,id}' FROM catalog_page WHERE offset_rows = 0),
  'DEV-686: attachment metadata resolves independently of a catalog page');
SELECT throws_ok($$SELECT public.ucat_live_resource_catalog_page(
  '10000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000005', 'questions', '', 0, 25
)$$, '42501', 'UCAT resource access required', 'DEV-686: browsing is restricted to assigned tutors');
SELECT throws_ok($$SELECT public.ucat_live_resource_metadata(
  '10000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000005', '[]'
)$$, '42501', 'UCAT resource access required', 'DEV-686: lookups are restricted to assigned tutors');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_resource_catalog_page(uuid,uuid,text,text,integer,integer)', 'EXECUTE'),
  'DEV-686: browsers cannot invoke the service-only catalog');

CREATE TEMP TABLE search_fixture AS
SELECT stem.id AS stem_id, question.id AS matching_question_id, sibling.id AS sibling_question_id
FROM public.question_stems stem
JOIN public.ucat_questions question ON question.question_stem_id = stem.id
CROSS JOIN LATERAL (
  SELECT extra.id
  FROM public.question_stems other_stem
  JOIN public.ucat_questions extra ON extra.question_stem_id = other_stem.id
  WHERE other_stem.section_id = stem.section_id AND other_stem.id <> stem.id
    AND other_stem.status = 'published' AND other_stem.deleted_at IS NULL AND extra.deleted_at IS NULL
  ORDER BY extra.id
  LIMIT 1
) sibling
WHERE stem.status = 'published' AND stem.deleted_at IS NULL AND question.deleted_at IS NULL
ORDER BY stem.id, question.id
LIMIT 1;

UPDATE public.ucat_questions
SET question_stem_id = (SELECT stem_id FROM search_fixture), index = 999
WHERE id = (SELECT sibling_question_id FROM search_fixture);

UPDATE public.ucat_questions
SET question_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Catalog sibling fixture child token"}]}]}'
WHERE id = (SELECT matching_question_id FROM search_fixture);

UPDATE public.question_stems
SET stem_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Catalog sibling fixture common passage token"}]}]}'
WHERE id = (SELECT stem_id FROM search_fixture);

CREATE TEMP TABLE search_results AS
SELECT search, public.ucat_live_resource_catalog_page(
  '00000000-0000-0000-0000-000000000010',
  '50000000-0000-0000-0000-000000000005', 'questions', search, 0, 25
)->'items' AS items
FROM (VALUES ('Catalog sibling fixture child token'), ('Catalog sibling fixture common passage token')) AS searches(search);

SELECT is(
  (SELECT array_agg((item->>'id')::uuid) FROM search_results, jsonb_array_elements(items) AS item
    WHERE search = 'Catalog sibling fixture child token' AND item->>'kind' = 'question'),
  ARRAY[(SELECT matching_question_id FROM search_fixture)],
  'DEV-686: a question-text search includes the matching question and excludes its siblings');
SELECT ok(
  (SELECT items @> jsonb_build_array(jsonb_build_object('kind', 'stem', 'id', stem_id))
    FROM search_results, search_fixture WHERE search = 'Catalog sibling fixture child token'),
  'DEV-686: a question-text search can also show the matching stem');
SELECT ok(
  (SELECT items @> jsonb_build_array(
    jsonb_build_object('kind', 'question', 'id', matching_question_id),
    jsonb_build_object('kind', 'question', 'id', sibling_question_id)
  ) FROM search_results, search_fixture WHERE search = 'Catalog sibling fixture common passage token'),
  'DEV-686: individual questions can match their shared stem text');

SELECT is((
  SELECT public.ucat_live_resource_catalog_page(
    '00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'questions', 'Catalog sibling fixture common passage token', 0, 1,
    jsonb_build_object('section_id', jsonb_build_array(stem.section_id),
      'question_stem_category_id', jsonb_build_array(COALESCE(stem.question_stem_category_id::text, '__ucat_no_category__')))
  ) #>> '{items,0,id}'
  FROM search_fixture fixture JOIN public.question_stems stem ON stem.id = fixture.stem_id
), (SELECT stem_id::text FROM search_fixture),
  'DEV-686: section and category scope Questions before taking a one-row page');

SELECT is((
  SELECT public.ucat_live_resource_catalog_page(
    '00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'questions', 'Catalog sibling fixture common passage token', 0, 25,
    '{"question_stem_category_id":["ffffffff-ffff-ffff-ffff-ffffffffffff"]}'
  )->'items'
), '[]'::jsonb, 'DEV-686: stem taxonomy also applies to individual questions');

SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_resource_catalog_page(uuid,uuid,text,text,integer,integer,jsonb)', 'EXECUTE'),
  'DEV-686: browsers cannot invoke filtered catalog pages directly');

INSERT INTO public.question_tags (id, name)
VALUES ('f6860000-0000-4000-8000-000000000001', 'Catalog sibling fixture tag');

INSERT INTO public.questions_question_tags (question_id, tag_id)
SELECT matching_question_id, 'f6860000-0000-4000-8000-000000000001' FROM search_fixture;

INSERT INTO public.question_answer_options (question_id, index, answer_text)
SELECT matching_question_id, 999,
  '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Catalog sibling fixture distinct answer choice"}]}]}'
FROM search_fixture;

CREATE TEMP TABLE question_filter_results AS
SELECT name, public.ucat_live_resource_catalog_page(
  '00000000-0000-0000-0000-000000000010',
  '50000000-0000-0000-0000-000000000005', 'questions', search, 0, 25, filters
)->'items' AS items
FROM (VALUES
  ('tag', '', '{"question_tag_id":["f6860000-0000-4000-8000-000000000001"]}'::jsonb),
  ('answer option', 'Catalog sibling fixture distinct answer choice', '{}'::jsonb)
) AS queries(name, search, filters);

SELECT is((
  SELECT array_agg((item->>'id')::uuid ORDER BY item->>'kind' DESC)
  FROM question_filter_results, jsonb_array_elements(items) AS item WHERE name = 'tag'
), ARRAY[(SELECT stem_id FROM search_fixture), (SELECT matching_question_id FROM search_fixture)],
  'DEV-686: tags match the stem and tagged question but exclude untagged siblings');

SELECT is((
  SELECT array_agg((item->>'id')::uuid ORDER BY item->>'kind' DESC)
  FROM question_filter_results, jsonb_array_elements(items) AS item WHERE name = 'answer option'
), ARRAY[(SELECT stem_id FROM search_fixture), (SELECT matching_question_id FROM search_fixture)],
  'DEV-686: answer-option search matches the stem and owning question but excludes siblings');

SELECT is((
  SELECT public.ucat_live_resource_catalog_page(
    '00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'questions', 'Catalog sibling fixture common passage token', 0, 25,
    jsonb_build_object('visibility', jsonb_build_array(
      CASE WHEN projection.is_available_in_question_pool THEN '__ucat_not_in_practice_pool__' ELSE '__ucat_practice_pool__' END
    ))
  )->'items'
  FROM search_fixture fixture JOIN public.ucat_question_catalog_projection projection ON projection.stem_id = fixture.stem_id
), '[]'::jsonb, 'DEV-686: practice pool visibility applies before pagination to both stems and questions');

SELECT is((
  SELECT public.ucat_live_resource_catalog_page(
    '00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'questions', 'Catalog sibling fixture common passage token', 0, 25,
    '{"question_set_id":["ffffffff-ffff-ffff-ffff-ffffffffffff"]}'
  )->'items'
), '[]'::jsonb, 'DEV-686: selecting an unrelated set excludes both stems and questions');

WITH mock_fixture AS (
  SELECT mock.id
  FROM public.ucat_mocks mock
  JOIN public.question_sets component ON component.mock_id = mock.id
  WHERE mock.status = 'published' AND mock.deleted_at IS NULL
    AND component.status = 'published' AND component.deleted_at IS NULL
  ORDER BY mock.id
  LIMIT 1
)
SELECT ok((
  SELECT public.ucat_live_resource_catalog_page(
    '00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'set', '', 0, 1,
    jsonb_build_object('ucat_mock_id', jsonb_build_array(mock_fixture.id))
  ) #>> '{items,0,id}' IN (
    SELECT id::text FROM public.question_sets WHERE mock_id = mock_fixture.id
  )
  FROM mock_fixture
), 'DEV-686: the first Set result belongs to the selected Mock');

SELECT * FROM finish();
ROLLBACK;

BEGIN;
SELECT plan(8);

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

SELECT * FROM finish();
ROLLBACK;

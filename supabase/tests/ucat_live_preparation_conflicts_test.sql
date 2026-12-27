BEGIN;
SELECT plan(4);

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT')
WHERE id = '50000000-0000-0000-0000-000000000005';

CREATE TEMP TABLE prep_fixture AS
SELECT
  COALESCE((SELECT array_agg(id ORDER BY position) FROM public.ucat_live_session_attachments
    WHERE session_id = '50000000-0000-0000-0000-000000000005'), '{}'::uuid[]) AS original_ids,
  (SELECT jsonb_build_array(jsonb_build_object('resource_kind', 'learning-module', 'resource_id', id))
    FROM public.ucat_learning_modules WHERE kind = 'lesson' AND status = 'published' AND deleted_at IS NULL LIMIT 1) AS placements;

SELECT lives_ok(format(
  'SELECT public.ucat_live_replace_prepared_attachments(%L, %L, %L, %L)',
  '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  original_ids, placements
), 'DEV-686: the first editor can save against the ordered attachment IDs it loaded')
FROM prep_fixture;

SELECT throws_ok(format(
  'SELECT public.ucat_live_replace_prepared_attachments(%L, %L, %L, %L)',
  '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
  original_ids, '[]'
), 'PT409', 'Session content has changed', 'DEV-686: a second tab with old content cannot overwrite the saved plan')
FROM prep_fixture;

SELECT is((SELECT count(*) FROM public.ucat_live_session_attachments
  WHERE session_id = '50000000-0000-0000-0000-000000000005'), 1::bigint,
  'DEV-686: the winning edit remains intact');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_replace_prepared_attachments(uuid,uuid,uuid[],jsonb)', 'EXECUTE'),
  'DEV-686: the replacement RPC is service-only');

SELECT * FROM finish();
ROLLBACK;

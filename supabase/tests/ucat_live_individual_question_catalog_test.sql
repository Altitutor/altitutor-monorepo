BEGIN;
SELECT no_plan();

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1)
WHERE id = '50000000-0000-0000-0000-000000000005';
CREATE TEMP TABLE catalog_questions AS
SELECT id, question_stem_id, row_number() OVER (ORDER BY id) AS ordinal
FROM (SELECT DISTINCT ON (question.question_stem_id) question.id, question.question_stem_id
      FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
      WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL AND stem.status = 'published'
      ORDER BY question.question_stem_id, question.id) selected
ORDER BY id LIMIT 4;
SELECT is((SELECT count(*) FROM catalog_questions), 4::bigint, 'DEV-598: seeded published questions provide distinct stem fixtures');
UPDATE public.ucat_questions SET deleted_at = now() WHERE id = (SELECT id FROM catalog_questions WHERE ordinal = 2);
UPDATE public.question_stems SET status = 'draft' WHERE id = (SELECT question_stem_id FROM catalog_questions WHERE ordinal = 3);
UPDATE public.question_stems SET deleted_at = now() WHERE id = (SELECT question_stem_id FROM catalog_questions WHERE ordinal = 4);
CREATE TEMP TABLE question_catalog AS
SELECT public.ucat_live_session_catalog('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005') AS value;
SELECT ok((SELECT value->'questions' @> jsonb_build_array(jsonb_build_object('id', (SELECT id FROM catalog_questions WHERE ordinal = 1))) FROM question_catalog), 'DEV-598: an assigned tutor can select a published individual question');
SELECT ok(NOT (SELECT value->'questions' @> jsonb_build_array(jsonb_build_object('id', (SELECT id FROM catalog_questions WHERE ordinal = 2))) FROM question_catalog), 'DEV-598: deleted questions are not selectable');
SELECT ok(NOT (SELECT value->'questions' @> jsonb_build_array(jsonb_build_object('id', (SELECT id FROM catalog_questions WHERE ordinal = 3))) FROM question_catalog), 'DEV-598: questions from draft stems are not selectable');
SELECT ok(NOT (SELECT value->'questions' @> jsonb_build_array(jsonb_build_object('id', (SELECT id FROM catalog_questions WHERE ordinal = 4))) FROM question_catalog), 'DEV-598: questions from deleted stems are not selectable');
SELECT throws_ok($$SELECT public.ucat_live_session_catalog('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: the individual-question catalog remains restricted to assigned tutors');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_session_catalog(uuid,uuid)', 'EXECUTE'), 'DEV-598: browsers cannot invoke the service-only catalog');
SELECT * FROM finish();
ROLLBACK;

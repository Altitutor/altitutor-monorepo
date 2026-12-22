BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(3);

INSERT INTO public.staff_subjects (staff_id, subject_id)
SELECT '00000000-0000-0000-0000-000000000010', id
FROM public.subjects
WHERE name = 'UCAT'
ON CONFLICT DO NOTHING;

INSERT INTO public.question_stems (id, section_id, stem_text, status, access_scope, created_at)
SELECT
  ('45620000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  (SELECT id FROM public.ucat_sections WHERE section_number = 1 LIMIT 1),
  public.migrate_text_to_tiptap_jsonb(md5('audit stem ' || n) || md5('passage ' || n)),
  'draft', 'public', '2000-02-29T02:34:56Z'
FROM generate_series(1, 768) AS n;

INSERT INTO public.ucat_mcp_audit_runs (
  id, title, status, published_write_mode, selector, idempotency_key,
  request_hash, created_by, oauth_client_id
)
SELECT
  ('45630000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'Catalog audit ' || n, 'active', 'proposal_only', '{"kind":"manual"}',
  'catalog-audit-budget-' || n, lpad(n::text, 64, '0'),
  '00000000-0000-0000-0000-000000000010', 'catalog-audit-budget'
FROM generate_series(1, 4) AS n;

INSERT INTO public.ucat_mcp_audit_run_targets (run_id, content_type, content_id, status)
SELECT
  ('45630000-0000-4000-8000-' || lpad((1 + n % 4)::text, 12, '0'))::uuid,
  'stem', ('45620000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'failed'
FROM generate_series(1, 384) AS n;

INSERT INTO public.ucat_mcp_audit_run_targets (run_id, content_type, content_id, status)
VALUES (
  '45630000-0000-4000-8000-000000000001', 'stem',
  '45620000-0000-4000-8000-000000000001', 'failed'
);

CREATE FUNCTION pg_temp.catalog_buffers(filters text[]) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  plan jsonb;
BEGIN
  PERFORM public.tutor_ucat_list_question_catalog(
    p_created_from => '2000-02-29T02:34:56Z',
    p_created_to => '2000-02-29T02:34:56Z',
    p_ids_only => TRUE,
    p_audit_filters => filters
  );
  EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON)
    SELECT public.tutor_ucat_list_question_catalog(
      p_created_from => ''2000-02-29T02:34:56Z'',
      p_created_to => ''2000-02-29T02:34:56Z'',
      p_ids_only => TRUE,
      p_audit_filters => $1
    )' INTO plan USING filters;
  RETURN (plan #>> '{0,Plan,Shared Hit Blocks}')::bigint
       + (plan #>> '{0,Plan,Shared Read Blocks}')::bigint;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL work_mem = '64kB';
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}',
  true
);

CREATE TEMP TABLE catalog_audit_filters AS
SELECT ARRAY[
  '45630000-0000-4000-8000-000000000001:failed',
  '45630000-0000-4000-8000-000000000002:failed',
  '45630000-0000-4000-8000-000000000003:failed',
  '45630000-0000-4000-8000-000000000004:failed'
] AS filters;

SELECT is(
  public.tutor_ucat_list_question_catalog(
    p_created_from => '2000-02-29T02:34:56Z',
    p_created_to => '2000-02-29T02:34:56Z',
    p_ids_only => TRUE,
    p_page => 2,
    p_page_size => 2,
    p_audit_filters => filters
  ),
  '{"total":384,"questionTotal":0,"page":2,"pageSize":2,"items":[{"id":"45620000-0000-4000-8000-000000000003"},{"id":"45620000-0000-4000-8000-000000000004"}]}'::jsonb,
  'Overlapping named audit filters count each stem once and preserve ID pagination'
)
FROM catalog_audit_filters;

SELECT is(
  public.tutor_ucat_list_question_catalog(
    p_created_from => '2000-02-29T02:34:56Z',
    p_created_to => '2000-02-29T02:34:56Z',
    p_ids_only => TRUE,
    p_page => 384,
    p_page_size => 2,
    p_audit_filters => array_append(filters, 'not_audited')
  ),
  '{"total":768,"questionTotal":0,"page":384,"pageSize":2,"items":[{"id":"45620000-0000-4000-8000-000000000767"},{"id":"45620000-0000-4000-8000-000000000768"}]}'::jsonb,
  'Not audited can be combined with named audit runs without losing unaudited stems'
)
FROM catalog_audit_filters;

SELECT cmp_ok(
  pg_temp.catalog_buffers(filters),
  '<',
  pg_temp.catalog_buffers(NULL) + 12000::bigint,
  'Combining audit filters adds bounded buffer work to the same catalog selection'
)
FROM catalog_audit_filters;

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;

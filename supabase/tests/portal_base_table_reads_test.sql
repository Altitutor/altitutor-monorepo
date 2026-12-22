BEGIN;

-- Verify the policy changes before running the role-level assertions.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class
    WHERE oid IN (
      'public.print_connector_state'::regclass,
      'public.student_online_product_relationships'::regclass,
      'public.ucat_communication_preferences'::regclass
    )
      AND NOT relrowsecurity
  ) THEN
    RAISE EXCEPTION 'Portal base-table row-level security must be enabled';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'print_connector_state',
        'student_online_product_relationships',
        'ucat_communication_preferences'
      )
      AND cmd IN ('SELECT', 'ALL')
      AND (tablename, policyname) NOT IN (
        ('print_connector_state', 'ADMINSTAFF read print connector state'),
        ('student_online_product_relationships', 'ADMINSTAFF full access to online product relationships')
      )
  ) THEN
    RAISE EXCEPTION 'Unexpected portal base-table read policy';
  END IF;
END;
$$;

SELECT plan(15);

SELECT ok(
  NOT has_any_column_privilege('anon', table_name, 'SELECT'),
  format('anonymous SELECT remains denied on %s', table_name)
)
FROM (VALUES
  ('public.print_connector_state'),
  ('public.student_online_product_relationships'),
  ('public.ucat_communication_preferences')
) AS tables(table_name);

INSERT INTO public.print_connector_state (connector_id, status)
VALUES ('dev386-test-connector', 'healthy');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO public.student_online_product_relationships (student_id, product)
VALUES ('10000000-0000-0000-0000-000000000001', 'STUDENT_WEB')
ON CONFLICT (student_id, product) DO NOTHING;

SELECT lives_ok(
  $sql$
    SELECT public.set_ucat_communication_preferences(
      (SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
      '10000000-0000-0000-0000-000000000001', 'alice.williams@student.test',
      true, false, false, false, 'ucat_preference_centre', 'test', 'Test consent wording'
    )
  $sql$,
  'the server route can save the authenticated Student’s preferences'
);
SELECT is(
  (SELECT weekly_progress_and_guidance FROM public.ucat_communication_preferences
    WHERE student_id = '10000000-0000-0000-0000-000000000001'),
  true,
  'the server route can read the saved preference'
);
SELECT ok(EXISTS (
  SELECT FROM public.student_online_product_relationships
  WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'STUDENT_WEB'
), 'the service retains product relationship access');
SELECT ok(EXISTS (
  SELECT FROM public.print_connector_state WHERE connector_id = 'dev386-test-connector'
), 'the service retains connector access');

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT ok(public.is_tutor(), 'the Tutor fixture has the Tutor role');

SELECT results_eq(
  'SELECT (SELECT count(*) FROM public.print_connector_state),
          (SELECT count(*) FROM public.student_online_product_relationships),
          (SELECT count(*) FROM public.ucat_communication_preferences)',
  'VALUES (0::bigint, 0::bigint, 0::bigint)',
  'Tutor cannot read rows from the three base tables'
);
SELECT is(
  (SELECT connector_online FROM public.vtutor_office_print_settings),
  true,
  'Tutor print settings expose the online indicator'
);

SELECT set_config('request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(public.current_student_id(), '10000000-0000-0000-0000-000000000001'::uuid,
  'the Student fixture resolves to the Student with the saved relationship and preference');
SELECT results_eq(
  'SELECT (SELECT count(*) FROM public.print_connector_state),
          (SELECT count(*) FROM public.student_online_product_relationships),
          (SELECT count(*) FROM public.ucat_communication_preferences)',
  'VALUES (0::bigint, 0::bigint, 0::bigint)',
  'Student cannot read rows from the three base tables'
);

SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT ok(public.is_adminstaff_active(), 'the AdminStaff fixture has active AdminStaff access');
SELECT results_eq(
  $sql$
    SELECT EXISTS (SELECT FROM public.print_connector_state
                   WHERE connector_id = 'dev386-test-connector'),
           EXISTS (SELECT FROM public.student_online_product_relationships
                   WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'STUDENT_WEB'),
           EXISTS (SELECT FROM public.ucat_communication_preferences)
  $sql$,
  'VALUES (true, true, false)',
  'AdminStaff retains connector and relationship access and preferences remain service-only'
);

RESET ROLE;
UPDATE public.print_connector_state SET status = 'offline'
WHERE connector_id = 'dev386-test-connector';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is(
  (SELECT connector_online FROM public.vtutor_office_print_settings),
  false,
  'Tutor print settings expose the offline indicator'
);

SELECT * FROM finish();
ROLLBACK;

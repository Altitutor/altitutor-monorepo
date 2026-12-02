BEGIN;
SELECT plan(14);

CREATE TEMP TABLE absence_case AS
SELECT assignment.id, assignment.student_id
FROM public.sessions_students assignment
JOIN public.sessions session ON session.id = assignment.session_id
WHERE NOT assignment.planned_absence AND NOT assignment.was_trial AND session.billing_type IS NOT NULL
ORDER BY session.start_at DESC LIMIT 1;

INSERT INTO public.sessions (id, type, status, start_at, end_at)
VALUES ('a2480000-0000-4000-8000-000000000001', 'HOMEWORK_HELP', 'ACTIVE', now() + interval '2 days', now() + interval '2 days 1 hour');

CREATE TEMP TABLE absence_request AS
SELECT jsonb_build_array(jsonb_build_object(
  'original_sessions_students_id', id,
  'student_id', student_id,
  'target_session_id', 'a2480000-0000-4000-8000-000000000001',
  'billing_treatment', 'charge',
  'mode', 'log'
)) AS operations
FROM absence_case;

SELECT is(
  (public.save_student_absence_decisions(
    (SELECT operations FROM absence_request), '00000000-0000-0000-0000-000000000001',
    'admin_discretion', 'Keep the original payable while offering Homework Help.'
  )->>'success')::boolean,
  true, 'Admin can log a planned absence with a free replacement while retaining the original charge'
);

SELECT ok(
  (SELECT assignment.planned_absence AND assignment.is_rescheduled
    AND public.session_student_is_chargeable(assignment.id)
   FROM public.sessions_students assignment JOIN absence_case fixture USING (id)),
  'planned absence and a replacement link do not negate an explicit charge'
);
SELECT ok(
  (SELECT NOT public.session_student_is_chargeable(assignment.rescheduled_sessions_students_id)
   FROM public.sessions_students assignment JOIN absence_case fixture USING (id)),
  'Homework Help stays free'
);

CREATE TEMP TABLE assignment_before_edit AS
SELECT assignment.id, assignment.rescheduled_sessions_students_id
FROM public.sessions_students assignment JOIN absence_case fixture USING (id);

SELECT is(
  (public.save_student_absence_decisions(
    (SELECT jsonb_set(jsonb_set(operations, '{0,billing_treatment}', '"credit"'), '{0,mode}', '"edit"') FROM absence_request),
    '00000000-0000-0000-0000-000000000001', 'admin_discretion', 'Waive the original charge after review.'
  )->>'success')::boolean,
  true, 'Admin can edit original billing after logging the absence'
);
SELECT is(
  (SELECT assignment.rescheduled_sessions_students_id FROM public.sessions_students assignment JOIN absence_case fixture USING (id)),
  (SELECT rescheduled_sessions_students_id FROM assignment_before_edit),
  'editing billing retains the existing Homework Help assignment'
);
SELECT ok(
  (SELECT NOT public.session_student_is_chargeable(id) FROM absence_case),
  'the billing-only edit removes the original obligation'
);
SELECT ok(
  (SELECT count(*) = 1 FROM public.sessions_students WHERE session_id = 'a2480000-0000-4000-8000-000000000001'),
  'the replacement assignment is not duplicated'
);

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.save_student_absence_decisions(jsonb,uuid,text,text)', 'EXECUTE'),
  'student and tutor clients cannot directly call the admin billing command'
);

SELECT is(
  (public.save_student_absence_decisions(
    (SELECT jsonb_set(jsonb_set(operations, '{0,billing_treatment}', '"credit"'), '{0,mode}', '"edit"') FROM absence_request),
    '00000000-0000-0000-0000-000000000001', 'admin_discretion', 'Identical retry.'
  )->>'success')::boolean,
  true, 'an identical update is idempotent'
);
SELECT is(
  (SELECT count(*) FROM public.domain_events
    WHERE event_name = 'session.student_absence_billing_decided'
      AND payload->>'reason' = 'Waive the original charge after review.'),
  1::bigint, 'the staff reason is written once even on retry'
);
SELECT is(
  (public.save_student_absence_decisions(
    (SELECT jsonb_set(operations, '{0,mode}', '"edit"') FROM absence_request),
    '00000000-0000-0000-0000-000000000001', 'admin_discretion', NULL
  )->>'success')::boolean,
  false, 'editing billing without a reason is rejected'
);
SELECT is(
  (public.save_student_absence_decisions(
    (SELECT jsonb_set(jsonb_set(operations, '{0,mode}', '"clear"'), '{0,target_session_id}', 'null') ||
      jsonb_build_array(jsonb_build_object('mode', 'edit', 'billing_treatment', 'charge',
        'student_id', operations->0->>'student_id', 'original_sessions_students_id', 'ff000000-0000-4000-8000-000000000001'))
     FROM absence_request),
    '00000000-0000-0000-0000-000000000001', 'admin_discretion', 'Two commands, one assignment is invalid.'
  )->>'success')::boolean,
  false, 'an invalid decision rolls back the batch'
);
SELECT ok(
  (SELECT assignment.planned_absence FROM public.sessions_students assignment JOIN absence_case fixture USING (id)),
  'the prior absence remains after the batch fails'
);
SELECT is(
  (public.save_student_absence_decisions(
    (SELECT jsonb_set(jsonb_set(operations, '{0,mode}', '"clear"'), '{0,target_session_id}', 'null') FROM absence_request),
    '00000000-0000-0000-0000-000000000001', 'admin_discretion', NULL
  )->>'success')::boolean,
  true, 'undo restores the original assignment without a legacy flag requirement'
);

SELECT * FROM finish();
ROLLBACK;

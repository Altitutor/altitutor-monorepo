BEGIN;
SELECT plan(30);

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


-- Regular replacement changes may require both old invoice lines to be credited.
CREATE TEMP TABLE billed_absence_case AS
SELECT source.type, source.subject_id, source.billing_type, fixture.student_id,
  'a2480000-0000-4000-8000-000000000011'::uuid AS original_session,
  'a2480000-0000-4000-8000-000000000012'::uuid AS first_replacement,
  'a2480000-0000-4000-8000-000000000013'::uuid AS latest_replacement,
  'a2480000-0000-4000-8000-000000000014'::uuid AS original_assignment,
  'a2480000-0000-4000-8000-000000000015'::uuid AS invoice_id
FROM absence_case fixture
CROSS JOIN LATERAL (
  SELECT type, subject_id, billing_type FROM public.sessions
  WHERE billing_type IS NOT NULL AND subject_id IS NOT NULL AND type <> 'TRIAL_SESSION'
  LIMIT 1
) source;

INSERT INTO public.sessions (id, type, class_id, subject_id, start_at, end_at, status, billing_type)
SELECT session_id, fixture.type, selected_class, fixture.subject_id,
  now() + (day || ' days')::interval, now() + (day || ' days 1 hour')::interval, 'ACTIVE', fixture.billing_type
FROM billed_absence_case fixture
CROSS JOIN LATERAL (VALUES
  (fixture.original_session, '20000000-0000-0000-0000-000000000001'::uuid, 2),
  (fixture.first_replacement, '20000000-0000-0000-0000-000000000002'::uuid, 3),
  (fixture.latest_replacement, '20000000-0000-0000-0000-000000000002'::uuid, 4)
) fixture_session(session_id, selected_class, day);

INSERT INTO public.sessions_students (id, session_id, student_id)
SELECT original_assignment, original_session, student_id FROM billed_absence_case;

CREATE TEMP TABLE billed_absence_requests AS
SELECT jsonb_build_array(jsonb_build_object(
  'student_id', student_id, 'original_sessions_students_id', original_assignment,
  'billing_treatment', 'credit', 'mode', 'log', 'target_session_id', first_replacement
)) AS book_first, jsonb_build_array(jsonb_build_object(
  'student_id', student_id, 'original_sessions_students_id', original_assignment,
  'billing_treatment', 'credit', 'mode', 'edit', 'target_session_id', latest_replacement
)) AS switch, jsonb_build_array(jsonb_build_object(
  'student_id', student_id, 'original_sessions_students_id', original_assignment,
  'billing_treatment', 'credit', 'mode', 'edit'
)) AS detach
FROM billed_absence_case;

SELECT is((public.save_student_absence_decisions(
  (SELECT jsonb_set(book_first, '{0,target_session_id}', to_jsonb(original_session))
   FROM billed_absence_requests CROSS JOIN billed_absence_case),
  '00000000-0000-0000-0000-000000000001', 'admin_discretion'
)->>'error'), 'Choose a different replacement session', 'a new same-session reschedule is rejected');

SELECT is((public.log_student_absences_with_billing(
  (SELECT jsonb_build_array(((book_first->0) - 'mode' - 'billing_treatment') ||
      jsonb_build_object('action', 'reschedule', 'target_session_id', original_session))
   FROM billed_absence_requests CROSS JOIN billed_absence_case),
  '00000000-0000-0000-0000-000000000001', 'admin_discretion'
)->>'success')::boolean, false, 'the legacy Admin billing command also rejects the same session');

SELECT is((public.save_student_absence_decisions(
  (SELECT book_first FROM billed_absence_requests), '00000000-0000-0000-0000-000000000001', 'admin_discretion'
)->>'success')::boolean, true, 'the first regular replacement can be booked');

INSERT INTO public.invoices (
  id, student_id, stripe_invoice_id, invoice_date, amount_due_cents, amount_paid_cents, currency, status
)
SELECT invoice_id, student_id, 'in_dev248_two_lines', current_date, 14000, 0, 'AUD', 'draft'
FROM billed_absence_case;

INSERT INTO public.invoice_items (
  invoice_id, sessions_students_id, stripe_invoice_item_id, amount_cents, description,
  is_subsidy, is_fee, line_kind, session_id, student_id
)
SELECT fixture.invoice_id, ss.id, 'ii_dev248_' || ss.id, 7000, 'Dev 248 fixture', false, false,
  'session_charge', ss.session_id, ss.student_id
FROM billed_absence_case fixture
JOIN public.sessions_students ss ON ss.student_id = fixture.student_id
  AND ss.session_id IN (fixture.original_session, fixture.first_replacement);

SELECT is((public.save_student_absence_decisions(
  (SELECT switch FROM billed_absence_requests), '00000000-0000-0000-0000-000000000001', 'admin_discretion'
)->>'success')::boolean, true, 'switching between invoiced regular replacements succeeds');

SELECT ok((
  SELECT new_charge.depends_on_adjustment_id = original_credit.id
    AND new_charge.additional_dependency_id = former_credit.id
  FROM billed_absence_case fixture
  JOIN public.sessions_students former ON former.session_id = fixture.first_replacement AND former.student_id = fixture.student_id
  JOIN public.sessions_students latest ON latest.session_id = fixture.latest_replacement AND latest.student_id = fixture.student_id
  JOIN public.session_billing_adjustments former_credit ON former_credit.sessions_students_id = former.id AND former_credit.kind = 'credit_note'
  JOIN public.session_billing_adjustments original_credit ON original_credit.sessions_students_id = fixture.original_assignment AND original_credit.kind = 'credit_note'
  JOIN public.session_billing_adjustments new_charge ON new_charge.sessions_students_id = latest.id AND new_charge.kind = 'session_charge'
), 'the replacement charge waits for credits on both previously invoiced sessions');

CREATE TEMP TABLE dual_credit_adjustments AS
SELECT original_credit.id AS original_credit_id, new_charge.id AS new_charge_id, new_charge.additional_dependency_id AS former_credit_id
FROM billed_absence_case fixture
JOIN public.sessions_students latest ON latest.session_id = fixture.latest_replacement AND latest.student_id = fixture.student_id
JOIN public.session_billing_adjustments new_charge ON new_charge.sessions_students_id = latest.id AND new_charge.kind = 'session_charge'
JOIN public.session_billing_adjustments original_credit ON original_credit.sessions_students_id = fixture.original_assignment AND original_credit.kind = 'credit_note';

UPDATE public.session_billing_adjustments SET status = 'superseded'
WHERE id = (SELECT original_credit_id FROM dual_credit_adjustments);
UPDATE public.session_billing_adjustments SET next_attempt_at = now()
WHERE id = (SELECT new_charge_id FROM dual_credit_adjustments);
SELECT is((
  SELECT count(*) FROM public.claim_session_billing_adjustments_by_ids(
    ARRAY[(SELECT new_charge_id FROM dual_credit_adjustments)], 1)
), 0::bigint, 'the former credit still blocks the new charge after the original credit is superseded');

UPDATE public.session_billing_adjustments SET status = 'failed'
WHERE id = (SELECT former_credit_id FROM dual_credit_adjustments);
SELECT is((
  SELECT issue FROM public.vadmin_reconciliation_session_billing_adjustments
  WHERE adjustment_id = (SELECT new_charge_id FROM dual_credit_adjustments)
), 'blocked_by_failed_dependency', 'a failed former replacement credit appears as a reconciliation blocker');
UPDATE public.session_billing_adjustments SET status = 'pending'
WHERE id IN (SELECT original_credit_id FROM dual_credit_adjustments UNION ALL SELECT former_credit_id FROM dual_credit_adjustments);


INSERT INTO public.invoice_items (
  invoice_id, sessions_students_id, stripe_invoice_item_id, amount_cents, description,
  is_subsidy, is_fee, line_kind, session_id, student_id
)
SELECT fixture.invoice_id, ss.id, 'ii_dev248_' || ss.id, 7000, 'Dev 248 fixture', false, false,
  'session_charge', ss.session_id, ss.student_id
FROM billed_absence_case fixture
JOIN public.sessions_students ss ON ss.student_id = fixture.student_id AND ss.session_id = fixture.latest_replacement;

CREATE TEMP TABLE detach_reply AS SELECT public.save_student_absence_decisions(
  (SELECT detach FROM billed_absence_requests), '00000000-0000-0000-0000-000000000001', 'admin_discretion'
) AS result;

SELECT ok((SELECT (result->>'success')::boolean FROM detach_reply), 'an invoiced replacement can be detached');
SELECT ok((
  SELECT result->'billing_adjustment_ids' ? a.id::text
  FROM billed_absence_case fixture
  JOIN public.sessions_students former ON former.session_id = fixture.latest_replacement AND former.student_id = fixture.student_id
  JOIN public.session_billing_adjustments a ON a.sessions_students_id = former.id AND a.kind = 'credit_note'
  CROSS JOIN LATERAL (SELECT public.save_student_absence_decisions(
    (SELECT detach FROM billed_absence_requests), '00000000-0000-0000-0000-000000000001', 'admin_discretion'
  ) AS result) retry
), 'an identical save retry still returns the detached replacement credit');

UPDATE public.session_billing_adjustments
SET status = 'processing', attempt_count = 1
WHERE sessions_students_id = (SELECT original_assignment FROM billed_absence_case) AND kind = 'credit_note';
UPDATE public.session_billing_adjustments
SET stripe_credit_note_request_version = 1
WHERE sessions_students_id = (SELECT original_assignment FROM billed_absence_case) AND kind = 'credit_note';
UPDATE public.session_billing_adjustments
SET status = 'retryable'
WHERE sessions_students_id = (SELECT original_assignment FROM billed_absence_case) AND kind = 'credit_note';

SELECT is((public.save_student_absence_decisions(
  (SELECT jsonb_set(detach, '{0,billing_treatment}', '"charge"') FROM billed_absence_requests),
  '00000000-0000-0000-0000-000000000001', 'admin_discretion', 'Retain charge'
)->>'success')::boolean, true, 'an administrator can retain the original draft charge');
SELECT is((SELECT status::text FROM public.session_billing_adjustments
  WHERE sessions_students_id = (SELECT original_assignment FROM billed_absence_case) AND kind = 'credit_note'
), 'superseded', 'keeping the charge supersedes a credit that never sent a Stripe request');
SELECT is((public.save_student_absence_decisions(
  (SELECT detach FROM billed_absence_requests),
  '00000000-0000-0000-0000-000000000001', 'admin_discretion', 'Waive charge again'
)->>'success')::boolean, true, 'an administrator can waive the original draft charge again');
SELECT ok((SELECT status = 'pending' AND attempt_count = 0 AND depends_on_adjustment_id IS NULL
  FROM public.session_billing_adjustments
  WHERE sessions_students_id = (SELECT original_assignment FROM billed_absence_case) AND kind = 'credit_note'
), 'the already recorded credit reopens without resetting an old dependency or duplicating the obligation');

-- A retained self-link from historical data must not take the idempotent retry path.
UPDATE public.sessions_students
SET rescheduled_sessions_students_id = id, is_rescheduled = true,
  is_credited = false, credited_at = NULL, credited_by = NULL
WHERE id = (SELECT original_assignment FROM billed_absence_case);

CREATE TEMP VIEW same_session_state AS
SELECT
  (SELECT jsonb_agg(to_jsonb(ss) ORDER BY ss.id) FROM public.sessions_students ss
   WHERE ss.student_id = fixture.student_id
     AND ss.session_id IN (fixture.original_session, fixture.first_replacement, fixture.latest_replacement)) AS assignments,
  (SELECT jsonb_agg(to_jsonb(adjustment) ORDER BY adjustment.id)
   FROM public.session_billing_adjustments adjustment
   JOIN public.sessions_students ss ON ss.id = adjustment.sessions_students_id
   WHERE ss.student_id = fixture.student_id
     AND ss.session_id IN (fixture.original_session, fixture.first_replacement, fixture.latest_replacement)) AS adjustments,
  (SELECT count(*) FROM public.domain_events event WHERE event.subject_id = fixture.original_session) AS event_count
FROM billed_absence_case fixture;

CREATE TEMP TABLE same_session_before AS SELECT * FROM same_session_state;
CREATE TEMP TABLE same_session_reply AS
SELECT public.save_student_absence_decisions(
  jsonb_set(detach, '{0,target_session_id}', to_jsonb(original_session)),
  '00000000-0000-0000-0000-000000000001', 'admin_discretion'
) AS result
FROM billed_absence_requests CROSS JOIN billed_absence_case;

SELECT is((SELECT result->>'error' FROM same_session_reply),
  'Choose a different replacement session', 'a historical self-link cannot be resubmitted as a retry');
SELECT ok((SELECT NOT (result ? 'billing_adjustment_ids') FROM same_session_reply),
  'a rejected reschedule cannot dispatch pending billing adjustments');
SELECT results_eq('SELECT * FROM same_session_state', 'SELECT * FROM same_session_before',
  'rejection preserves assignments, billing adjustments and event count');

SELECT * FROM finish();
ROLLBACK;

alter table public.session_billing_adjustments
  add column admin_agent_billing_review jsonb,
  add column reviewed_issued_invoice jsonb,
  add column reviewed_stripe_invoice_id text,
  add column reviewed_draft_deletion_pending boolean not null default false,
  add column reviewed_draft_hold_reason text,
  add column reviewed_invoice_create_requested_at timestamptz,
  add column deferred_invoice_attempt jsonb;

-- The worker and the review agree on which legacy fee rows are refundable.
create function private.session_billing_credit_fees(p_line public.invoice_items)
returns table(id uuid, amount_cents integer, stripe_invoice_item_id text) language sql stable set search_path = '' as $$
  select fee.id, fee.amount_cents, fee.stripe_invoice_item_id from public.invoice_items fee
  where (p_line).line_kind = 'session_charge' and fee.invoice_id = (p_line).invoice_id
    and fee.sessions_students_id = (p_line).sessions_students_id and fee.is_fee and fee.deleted_at is null;
$$;
revoke all on function private.session_billing_credit_fees(public.invoice_items) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enqueue_session_billing_adjustment(
  p_sessions_students_id uuid,
  p_created_by uuid,
  p_reason_category text,
  p_reason_note text DEFAULT NULL,
  p_depends_on_adjustment_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_chargeable boolean;
  v_source_line public.invoice_items%ROWTYPE;
  v_source_credit public.credit_notes%ROWTYPE;
  v_kind public.session_billing_adjustment_kind;
  v_source_id uuid;
  v_idempotency_key text;
  v_adjustment_id uuid;
  v_reserved_charge_id uuid;
  v_next_attempt_at timestamptz;
  v_amount_cents integer;
  v_currency text;
BEGIN
  IF p_reason_category NOT IN (
    'approved_absence', 'extended_absence', 'admin_discretion',
    'attendance_correction', 'late_enrolment', 'unplanned_attendance',
    'treatment_change', 'system_reconciliation'
  ) THEN
    RAISE EXCEPTION 'Invalid billing adjustment reason category: %', p_reason_category;
  END IF;

  PERFORM 1
  FROM public.sessions_students
  WHERE id = p_sessions_students_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session student assignment not found: %', p_sessions_students_id;
  END IF;

  -- Native attendance writes can reconcile an invoice already accepted by
  -- the runner even if recording the adjustment's completion had failed.
  UPDATE public.session_billing_adjustments adjustment
  SET status='succeeded', completed_at=now(), last_error='Charge processed. Review the invoice notification.'
  WHERE adjustment.sessions_students_id=p_sessions_students_id AND adjustment.kind='session_charge'
    AND adjustment.status IN ('pending','retryable')
    AND adjustment.reviewed_issued_invoice->'matchesApproval' = 'true'::jsonb
    AND adjustment.reviewed_issued_invoice->'collectionUncollectible' IS DISTINCT FROM 'true'::jsonb
    AND adjustment.reviewed_issued_invoice->'collectionHeld' IS DISTINCT FROM 'true'::jsonb
    AND EXISTS (
      SELECT 1 FROM public.invoice_items issued
      JOIN public.invoices invoice ON invoice.id=issued.invoice_id
      WHERE issued.billing_adjustment_id=adjustment.id AND issued.sessions_students_id=p_sessions_students_id
        AND issued.line_kind='session_charge' AND issued.deleted_at IS NULL
        AND invoice.deleted_at IS NULL AND invoice.status IN ('open','paid')
        AND invoice.stripe_invoice_id=adjustment.reviewed_issued_invoice->>'stripeInvoiceId'
    );

  -- A charge with a provider reference may have finalized even when
  -- the runner has not saved its local invoice line yet.
  SELECT adjustment.id INTO v_reserved_charge_id
  FROM public.session_billing_adjustments adjustment
  WHERE adjustment.sessions_students_id=p_sessions_students_id
    AND adjustment.status IN ('pending','retryable','processing')
    AND (adjustment.deferred_invoice_attempt ?| array['requestedAt', 'stripeInvoiceId']
      OR (adjustment.kind='session_charge' AND adjustment.admin_agent_billing_review IS NOT NULL
        AND (adjustment.reviewed_stripe_invoice_id IS NOT NULL OR adjustment.reviewed_issued_invoice IS NOT NULL
          OR adjustment.reviewed_invoice_create_requested_at IS NOT NULL OR EXISTS (
          SELECT 1 FROM public.invoice_session_reservations reservation
          WHERE reservation.operation_id=adjustment.id AND reservation.sessions_students_id=p_sessions_students_id
            AND reservation.origin='session_runner' AND reservation.stripe_invoice_id IS NOT NULL
        ))))
  ORDER BY adjustment.created_at DESC, adjustment.id DESC
  LIMIT 1;

  v_is_chargeable := public.session_student_is_chargeable(p_sessions_students_id);

  SELECT ii.*
  INTO v_source_line
  FROM public.invoice_items ii
  JOIN public.invoices i ON i.id = ii.invoice_id
  WHERE ii.sessions_students_id = p_sessions_students_id
    AND ii.line_kind IN ('session_charge', 'restoration_charge')
    AND ii.is_fee = false
    AND ii.is_subsidy = false
    AND ii.deleted_at IS NULL
    AND i.deleted_at IS NULL
    AND i.status IN ('draft', 'open', 'paid')
  ORDER BY ii.created_at DESC, ii.id DESC
  LIMIT 1;

  IF v_source_line.id IS NOT NULL THEN
    SELECT cn.*
    INTO v_source_credit
    FROM public.credit_notes cn
    WHERE cn.source_invoice_item_id = v_source_line.id
      AND cn.status <> 'void'
    ORDER BY cn.created_at DESC, cn.id DESC
    LIMIT 1;
  END IF;

  IF NOT v_is_chargeable AND v_source_line.id IS NOT NULL
     AND v_source_credit.id IS NULL AND v_source_line.amount_cents > 0 THEN
    v_kind := 'credit_note';
    v_source_id := v_source_line.id;
  ELSIF v_is_chargeable AND v_source_line.id IS NULL THEN
    v_kind := 'session_charge';
    v_source_id := p_sessions_students_id;
  ELSIF v_is_chargeable AND v_source_credit.id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.invoice_items restoration
       JOIN public.invoices restoration_invoice ON restoration_invoice.id = restoration.invoice_id
       WHERE restoration.restores_credit_note_id = v_source_credit.id
         AND restoration.deleted_at IS NULL
         AND restoration_invoice.deleted_at IS NULL
         AND restoration_invoice.status IN ('draft', 'open', 'paid')
     ) THEN
    v_kind := 'restoration_charge';
    v_source_id := v_source_credit.id;
  ELSE
    UPDATE public.session_billing_adjustments
    SET
      status = 'superseded',
      completed_at = now(),
      last_error = 'Superseded because the current session obligation is already satisfied'
    WHERE sessions_students_id = p_sessions_students_id
      AND status IN ('pending', 'retryable')
      AND stripe_credit_note_command IS NULL
      AND id IS DISTINCT FROM v_reserved_charge_id;

    RETURN NULL;
  END IF;

  v_idempotency_key := concat(
    'session-billing:', p_sessions_students_id::text, ':', v_kind::text, ':', v_source_id::text
  );

  UPDATE public.session_billing_adjustments
  SET
    status = 'superseded',
    completed_at = now(),
    last_error = 'Superseded by a newer session billing obligation'
  WHERE sessions_students_id = p_sessions_students_id
    AND status IN ('pending', 'retryable')
      AND stripe_credit_note_command IS NULL
    AND idempotency_key <> v_idempotency_key
    AND id IS DISTINCT FROM v_reserved_charge_id;

  v_next_attempt_at := CASE
      WHEN v_kind = 'session_charge' THEN GREATEST(
        now(),
        COALESCE(
          (
            SELECT private.session_billing_cutoff_at(s.start_at)
            FROM public.sessions s
            JOIN public.sessions_students ss ON ss.session_id = s.id
            WHERE ss.id = p_sessions_students_id
          ),
          now()
        )
      )
      ELSE now()
    END;

  v_amount_cents := CASE
      WHEN v_kind = 'credit_note' THEN v_source_line.amount_cents + COALESCE((
        SELECT sum(fee.amount_cents)::integer
        FROM private.session_billing_credit_fees(v_source_line) fee
      ), 0)
      WHEN v_kind = 'restoration_charge' THEN v_source_line.amount_cents
      ELSE NULL
    END;
  v_currency := CASE
      WHEN v_kind = 'credit_note' THEN COALESCE(
        (SELECT currency FROM public.invoices WHERE id = v_source_line.invoice_id),
        'AUD'
      )
      WHEN v_kind = 'restoration_charge' THEN v_source_credit.currency
      ELSE 'AUD'
    END;

  INSERT INTO public.session_billing_adjustments (
    sessions_students_id,
    kind,
    source_invoice_item_id,
    source_credit_note_id,
    depends_on_adjustment_id,
    amount_cents,
    currency,
    reason_category,
    reason_note,
    idempotency_key,
    created_by,
    next_attempt_at
  )
  VALUES (
    p_sessions_students_id,
    v_kind,
    CASE WHEN v_kind = 'credit_note' THEN v_source_line.id END,
    CASE WHEN v_kind = 'restoration_charge' THEN v_source_credit.id END,
    p_depends_on_adjustment_id,
    v_amount_cents,
    v_currency,
    p_reason_category,
    NULLIF(trim(p_reason_note), ''),
    v_idempotency_key,
    p_created_by,
    v_next_attempt_at
  )
  ON CONFLICT (idempotency_key) DO UPDATE
  SET
    reason_note = CASE WHEN public.session_billing_adjustments.admin_agent_billing_review IS NOT NULL
      THEN public.session_billing_adjustments.reason_note
      ELSE COALESCE(EXCLUDED.reason_note, public.session_billing_adjustments.reason_note) END,
    depends_on_adjustment_id = COALESCE(
      EXCLUDED.depends_on_adjustment_id,
      public.session_billing_adjustments.depends_on_adjustment_id
    )
  RETURNING id INTO v_adjustment_id;

  -- Reopen the same obligation if it was superseded before any credit note
  -- could have been sent. Version 1 saves the immutable command before sending it.
  UPDATE public.session_billing_adjustments
  SET status = 'pending', attempt_count = 0, next_attempt_at = v_next_attempt_at,
    completed_at = NULL, last_error = NULL,
    depends_on_adjustment_id = p_depends_on_adjustment_id,
    amount_cents = v_amount_cents,
    currency = v_currency,
    reason_category = p_reason_category,
    reason_note = NULLIF(trim(p_reason_note), ''),
    created_by = p_created_by,
    admin_agent_billing_review = NULL
  WHERE id = v_adjustment_id AND status = 'superseded'
    AND reviewed_invoice_create_requested_at IS NULL
    AND stripe_credit_note_command IS NULL
    AND (attempt_count = 0 OR kind <> 'credit_note' OR stripe_credit_note_request_version = 1);

  RETURN v_adjustment_id;
END;
$$;

create function private.admin_agent_require_no_invoice_reservation(p_assignment uuid)
returns void language plpgsql set search_path = '' as $$
declare
  session_id uuid;
begin
  select a.session_id into session_id from public.sessions_students a
    join public.invoice_session_reservations reservation on reservation.sessions_students_id=a.id
    where a.id=p_assignment;
  if found then
    raise exception using message = format('Invoice creation is already reserved. Review billing in Session Details at /sessions/%s before changing the assignment.',session_id), errcode='PT422';
  end if;
end;
$$;
revoke all on function private.admin_agent_require_no_invoice_reservation(uuid) from public, anon, authenticated, service_role;

-- The invoice worker chooses collection and delivery from these live rows.
-- Include their current values in any proposal that can start invoicing immediately.
create function private.admin_agent_billing_route(p_student uuid, p_credit boolean, p_dispatch boolean default false)
returns jsonb language plpgsql set search_path = '' as $$
declare
  student_email text;
  preferences public.students_billing;
  card public.student_payment_methods;
  parent_routes jsonb;
  route_fingerprint text;
  to_student boolean;
  to_parents boolean;
begin
  select nullif(email,'') into student_email from public.students where id=p_student for update nowait;
  select * into preferences from public.students_billing where student_id=p_student for share nowait;
  if not p_credit and preferences.student_id is not null and preferences.auto_bill_enabled then
    select * into card from public.student_payment_methods
    where student_id=p_student and is_default order by id limit 1 for share nowait;
  end if;
  to_student := coalesce(preferences.invoice_email_to_student,not p_credit);
  to_parents := coalesce(preferences.invoice_email_to_parents,not p_credit);
  perform 1 from public.parents_students where student_id=p_student order by id for share nowait;
  perform 1 from public.parents parent where exists (
    select 1 from public.parents_students link where link.student_id=p_student and link.parent_id=parent.id
  ) order by parent.id for share nowait;
  select coalesce(jsonb_agg(jsonb_build_object('parent',concat_ws(' ',parent.first_name,parent.last_name),
    'email',parent.email) order by parent.id),'[]') into parent_routes
  from public.parents parent where nullif(parent.email,'') is not null and exists (
    select 1 from public.parents_students link where link.student_id=p_student and link.parent_id=parent.id
  );
  route_fingerprint := encode(extensions.digest(jsonb_build_array(
    case when not p_credit then coalesce(preferences.auto_bill_enabled,true) end,
    card.stripe_payment_method_id,card.card_country,to_student,to_parents,
    case when to_student or not p_credit then student_email end,
    case when to_parents or not p_credit then parent_routes end)::text,'sha256'),'hex');
  if p_dispatch then
    return jsonb_build_object('routeFingerprint',route_fingerprint,
      'studentEmail',student_email,
      'parentEmails',(select coalesce(jsonb_agg(email order by position),'[]')
        from (select entry->'email' email,min(position) position
          from jsonb_array_elements(parent_routes) with ordinality route(entry,position) group by entry->'email') addresses),
      'billing',case when preferences.student_id is null then null else jsonb_build_object(
        'student_id',p_student,'stripe_customer_id',preferences.stripe_customer_id,
        'payment_methods',case when card.id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
          'stripe_payment_method_id',card.stripe_payment_method_id,'card_country',card.card_country)) end,
        'auto_bill_enabled',preferences.auto_bill_enabled,
        'invoice_email_to_student',to_student,'invoice_email_to_parents',to_parents) end);
  end if;
  return jsonb_build_object(
    'collection',case when p_credit then null when card.id is null then 'Invoice for manual payment'
      else 'Attempt automatic payment' end,
    'paymentMethod',case when card.id is not null then upper(card.card_brand) || ' ending in ' || card.card_last4 end,
    'cardCountry',card.card_country,
    'billingCustomer',case when not p_credit then 'Use existing billing customer' end,
    'billingAccountEmail',case when not p_credit and card.id is null
      then 'Existing Stripe email required for manual payment. Review a missing email in Student Billing.' end,
    'studentInvoiceEmail',case when to_student then student_email end,
    'parentInvoiceEmails',case when to_parents then parent_routes else '[]'::jsonb end,
    'routeFingerprint',route_fingerprint,'customerId',preferences.stripe_customer_id,
    'paymentMethodId',card.stripe_payment_method_id
  );
end;
$$;
revoke all on function private.admin_agent_billing_route(uuid,boolean,boolean) from public, anon, authenticated, service_role;

create function private.admin_agent_session_billing_review(p_assignment uuid, p_chargeable boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  line public.invoice_items;
  invoice public.invoices;
  credit public.credit_notes;
  adjustments jsonb;
  fees jsonb;
  fee_amount integer;
  effect text;
  reviewed_session_id uuid;
  credit_route jsonb;
  affected_student uuid;
begin
  perform private.admin_agent_require_no_invoice_reservation(p_assignment);
  SELECT ii.* INTO line
  FROM public.invoice_items ii JOIN public.invoices i ON i.id = ii.invoice_id
  WHERE ii.sessions_students_id = p_assignment
    AND ii.line_kind IN ('session_charge', 'restoration_charge')
    AND NOT ii.is_fee AND NOT ii.is_subsidy AND ii.deleted_at IS NULL AND i.deleted_at IS NULL
    AND (i.status <> 'void' OR ii.line_kind = 'session_charge')
  ORDER BY ii.created_at DESC, ii.id DESC LIMIT 1 FOR SHARE OF ii, i;

  if found then
    select * into invoice from public.invoices where id = line.invoice_id;
    if invoice.status not in ('draft','open','paid') then
      raise exception using message=format(
        'This assignment is on an invoice with status %s. Review the invoice at /invoices/%s before changing the booking.',
        invoice.status,invoice.id
      ),errcode='PT422';
    end if;
    select * into credit from public.credit_notes
      where source_invoice_item_id = line.id and status <> 'void'
      order by created_at desc, id desc limit 1 for share;
    perform 1 from public.invoice_items fee where fee.id in (
      select id from private.session_billing_credit_fees(line)
    ) order by fee.id for share;
    select coalesce(sum(fee.amount_cents), 0), coalesce(jsonb_agg(to_jsonb(fee) order by fee.id), '[]')
      into fee_amount, fees from private.session_billing_credit_fees(line) fee;
  end if;
  perform 1 from public.session_billing_adjustments
    where sessions_students_id = p_assignment and status in ('pending','retryable','processing','failed') order by id for share;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status,'kind',kind,
    'savedCreditCommand',stripe_credit_note_command is not null) order by id), '[]')
    into adjustments from public.session_billing_adjustments
    where sessions_students_id = p_assignment and status in ('pending','retryable','processing','failed');
  if exists (select 1 from jsonb_array_elements(adjustments) a
    where a->>'status' in ('processing','failed') or a->'savedCreditCommand'='true'::jsonb) then
    select session_id into reviewed_session_id from public.sessions_students where id=p_assignment;
    raise exception using message=format('Billing is processing or needs reconciliation. Review the assignment in Session Details at /sessions/%s.',
      reviewed_session_id), errcode='PT422';
  end if;
  if p_chargeable and credit.id is not null then
    select session_id into reviewed_session_id from public.sessions_students where id=p_assignment;
    raise exception using message=format(
      'This assignment already has a credit. Restore the charge through Session Details at /sessions/%s.',
      reviewed_session_id
    ),errcode='PT422';
  end if;
  if credit.id is not null and (credit.status <> 'issued' or credit.voided_at is not null
    or credit.invoice_id is distinct from invoice.id or upper(credit.currency) is distinct from upper(invoice.currency)
    or credit.amount_cents < line.amount_cents + coalesce(fee_amount,0)) then
    raise exception using message=format(
      'The existing credit does not cover the reviewed invoice charge. Review the invoice at /invoices/%s before changing the booking.',
      invoice.id
    ),errcode='PT422';
  end if;
  effect := case
    when p_chargeable and invoice.id is not null then 'Keep the existing invoice charge'
    when p_chargeable then 'Eligible for future billing under the current Session rules'
    when credit.id is not null then 'Already credited'
    when line.amount_cents is null or line.amount_cents <= 0 then 'No invoice adjustment required'
    when invoice.status = 'paid' then 'Credit note applied to the customer balance'
    when invoice.status = 'draft' then
      'Wait for finalization. If the invoice is open, reduce its amount due. If it is paid, apply the credit to the customer balance.'
    else 'Credit note against the open invoice'
  end;
  if not p_chargeable and credit.id is null and line.amount_cents > 0 then
    if nullif(btrim(invoice.stripe_invoice_id),'') is null or nullif(btrim(line.stripe_invoice_item_id),'') is null or exists (
      select 1 from jsonb_array_elements(fees) fee where nullif(btrim(fee->>'stripe_invoice_item_id'),'') is null
    ) then
      raise exception using message=format('Invoice line evidence is unavailable. Review the invoice at /invoices/%s.',invoice.id),
        errcode='PT422';
    end if;
    select student_id into affected_student from public.sessions_students where id=p_assignment;
    credit_route := private.admin_agent_billing_route(affected_student,true);
    credit_route := (credit_route - 'routeFingerprint' - 'customerId' - 'paymentMethodId') || jsonb_build_object(
      'billingBinding',jsonb_build_object('kind','credit_note','student',affected_student,
        'assignment',p_assignment,'routeFingerprint',credit_route->'routeFingerprint',
        'credit',jsonb_build_object('invoice',invoice.id,'invoiceStatus',invoice.status,'stripeInvoiceId',invoice.stripe_invoice_id,
          'currency',invoice.currency,'sourceLine',line.id,'sourceStripeLineId',line.stripe_invoice_item_id,
          'sourceLineCents',line.amount_cents,'feeLines',fees,
          'amountCents',line.amount_cents + coalesce(fee_amount,0))));
  end if;
  return jsonb_strip_nulls(jsonb_build_object('invoice', invoice.id, 'invoiceStatus', invoice.status,
    'invoiceLineCents', line.amount_cents,
    'expectedAdjustmentCents', case
      when not p_chargeable and credit.id is null and line.amount_cents > 0 then line.amount_cents + coalesce(fee_amount,0)
    end,
    'currency', invoice.currency,
    'creditNote', credit.id, 'creditedAmountCents', credit.amount_cents, 'refundableFeeLines', fees,
    'existingAdjustments', adjustments, 'expectedEffect', effect, 'creditNotificationRoute',credit_route,
    'queueEffect', case when not p_chargeable and invoice.id is null and jsonb_array_length(adjustments) > 0
      then 'Supersede the pending billing adjustments for the original assignment' end));
end;
$$;
revoke all on function private.admin_agent_session_billing_review(uuid,boolean) from public, anon, authenticated, service_role;

create function private.admin_agent_future_price_basis(p_session public.sessions, p_student uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  pricing public.billing_pricing;
  override_price public.billing_pricing_overrides;
  subsidy public.student_subsidies;
  billing_instant timestamptz := date_trunc('milliseconds',p_session.start_at);
  resolved_subject_id uuid := coalesce(p_session.subject_id, (select subject_id from public.classes where id = p_session.class_id));
begin
  if p_session.billing_type is null then return null; end if;
  if resolved_subject_id is null or p_session.start_at is null or p_session.end_at is null then
    raise exception using message = format('Required billing facts are unavailable. Review the Session at /sessions/%s.', p_session.id), errcode = 'PT422';
  end if;
  select * into pricing from public.billing_pricing where billing_type = p_session.billing_type for share;
  select * into override_price from public.billing_pricing_overrides price
    where price.subject_id = resolved_subject_id and price.billing_type = p_session.billing_type
      and date_trunc('milliseconds',price.effective_from) <= billing_instant
      and (price.effective_until is null or date_trunc('milliseconds',price.effective_until) > billing_instant)
    order by price.created_at desc, price.id desc limit 1 for share;
  select * into subsidy from public.student_subsidies s
    where s.student_id = p_student and s.subject_id = resolved_subject_id and s.billing_type = p_session.billing_type
      and (s.effective_from is null or date_trunc('milliseconds',s.effective_from) <= billing_instant)
      and (s.effective_until is null or date_trunc('milliseconds',s.effective_until) > billing_instant)
    order by date_trunc('milliseconds',s.effective_from) desc nulls last, s.id desc limit 1 for share;
  if pricing.billing_type is null and override_price.id is null then
    raise exception using message = format('The applicable hourly rate is unavailable. Review billing for /sessions/%s.', p_session.id), errcode = 'PT422';
  end if;
  return jsonb_build_object('session',jsonb_build_object('id',p_session.id,'subjectId',resolved_subject_id,'billingType',p_session.billing_type,
    'startAt',p_session.start_at,'endAt',p_session.end_at),'studentId',p_student,
    'pricing',case when pricing.billing_type is null then '[]'::jsonb else jsonb_build_array(to_jsonb(pricing)) end,
    'pricingOverrides',case when override_price.id is null then '[]'::jsonb else jsonb_build_array(to_jsonb(override_price)) end,
    'subsidies',case when subsidy.id is null then '[]'::jsonb else jsonb_build_array(to_jsonb(subsidy)) end);
end;
$$;
revoke all on function private.admin_agent_future_price_basis(public.sessions,uuid) from public, anon, authenticated, service_role;

-- Match the runner's millisecond durations and double-precision half-up
-- rounding while keeping the full price basis for approval drift detection.
create function private.admin_agent_reviewed_booking_charge(p_basis jsonb)
returns jsonb language sql stable strict set search_path = '' as $$
  select case when jsonb_typeof(p_basis) = 'object' then jsonb_build_object(
    'billingDay', (times.start_at at time zone 'Australia/Adelaide')::date,
    'amountCents', floor(amount.cents) + case when amount.cents - floor(amount.cents) >= 0.5 then 1 else 0 end,
    'currency', lower(coalesce(p_basis#>>'{subsidies,0,currency}', rate.currency))
  ) end
  from (select (p_basis#>>'{session,startAt}')::timestamptz start_at,
    (p_basis#>>'{session,endAt}')::timestamptz end_at) times
  cross join lateral (select coalesce(p_basis#>>'{pricingOverrides,0,hourly_rate_cents}',
      p_basis#>>'{pricing,0,hourly_rate_cents}')::integer hourly_cents,
    coalesce(p_basis#>>'{pricingOverrides,0,currency}',p_basis#>>'{pricing,0,currency}') currency) rate
  cross join lateral (select (trunc(extract(epoch from times.end_at) * 1000) -
    trunc(extract(epoch from times.start_at) * 1000))::double precision / 3600000 hours) duration
  cross join lateral (select least(rate.hourly_cents, (p_basis#>>'{subsidies,0,price_cents}')::integer) * duration.hours cents) amount;
$$;
revoke all on function private.admin_agent_reviewed_booking_charge(jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_charge_snapshot(p_session public.sessions, p_student uuid)
returns jsonb language sql set search_path = '' as $$
  select jsonb_build_object('session',basis->'session',
    'charge',private.admin_agent_reviewed_booking_charge(basis))
  from (select private.admin_agent_future_price_basis(p_session,p_student) basis) pricing;
$$;
revoke all on function private.admin_agent_charge_snapshot(public.sessions,uuid) from public, anon, authenticated, service_role;

-- The existing roster trigger waits for Session start, while the ordinary
-- invoice run processes the day after its published nightly cutoff.
create function private.admin_agent_require_late_booking_review(p_start timestamptz, p_href text)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if p_start>now() and private.session_billing_cutoff_at(p_start)<=now() then
    raise exception using message=format(
      'This new booking is after the overnight billing cutoff and before Session start. Review billing in AdminWeb at %s.',p_href),
      errcode='PT422';
  end if;
  return null;
end;
$$;
revoke all on function private.admin_agent_require_late_booking_review(timestamptz,text) from public, anon, authenticated, service_role;

create function private.admin_agent_due_charge_review(
  p_session public.sessions, p_student uuid, p_materialize_session boolean default false
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  route jsonb := private.admin_agent_billing_route(p_student,false);
begin
  if route->>'customerId' is null then
    raise exception using message=format(
      'An existing billing account is required for an immediate charge. Review this Student at /students/%s?tab=billing.',p_student
    ),errcode='PT422';
  end if;
  if route->>'collection' = 'Invoice for manual payment' then
    raise exception using message=format(
      'The provider invoice email is unverified for this immediate manual charge. Review this Student at /students/%s?tab=billing.',p_student
    ),errcode='PT422';
  end if;
  return (route - 'routeFingerprint' - 'customerId' - 'paymentMethodId') || jsonb_build_object('billingBinding',
    jsonb_build_object('kind','session_charge','student',p_student,'routeFingerprint',route->'routeFingerprint',
      'customerId',route->'customerId','paymentMethodId',route->'paymentMethodId',
      'materializeForClass',case when p_materialize_session then p_session.class_id end,
      'price',private.admin_agent_charge_snapshot(p_session,p_student)));
end;
$$;
revoke all on function private.admin_agent_due_charge_review(public.sessions,uuid,boolean) from public, anon, authenticated, service_role;

-- Persist the approved facts before an adjustment becomes visible to either
-- billing worker entry point. Receipts expose only the human-readable review.
create function private.bind_admin_agent_billing(p_proposal uuid, p_review jsonb, p_result jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  with routes as (
    select distinct binding from jsonb_path_query(p_review,'$.**.billingBinding') binding
  ), matched as (
    select a.id, (
      select case when route.binding->>'materializeForClass' is null then route.binding
        else jsonb_set(route.binding,'{price,session,id}',to_jsonb(session.id)) end
      from routes route
      where a.kind::text=route.binding->>'kind'
        and assigned.student_id=(route.binding->>'student')::uuid
        and (
          assigned.id=(route.binding->>'assignment')::uuid
          or (a.kind='session_charge' and route.binding->>'materializeForClass' is null
            and session.id=(route.binding#>>'{price,session,id}')::uuid)
          or (a.kind='session_charge' and session.class_id=(route.binding->>'materializeForClass')::uuid
            and (session.start_at,session.end_at)=((route.binding#>>'{price,session,startAt}')::timestamptz,
              (route.binding#>>'{price,session,endAt}')::timestamptz)
            and session.deleted_at is null and session.calendar_tombstone_until is null
            and session.status='ACTIVE'
            and private.admin_agent_charge_snapshot(session,assigned.student_id)=
              jsonb_set(route.binding->'price','{session,id}',to_jsonb(session.id)))
        )
    ) binding
    from public.session_billing_adjustments a
    join public.sessions_students assigned on assigned.id=a.sessions_students_id
    join public.sessions session on session.id=assigned.session_id
    where p_result->'billingAdjustmentIds' ? a.id::text
  )
  update public.session_billing_adjustments a
  set admin_agent_billing_review=matched.binding || jsonb_build_object('proposal',p_proposal)
  from matched where a.id=matched.id and matched.binding is not null and a.admin_agent_billing_review is null;

  if exists (select 1 from public.session_billing_adjustments a
    where p_result->'billingAdjustmentIds' ? a.id::text
      and a.kind='session_charge' and a.status in ('pending','retryable')
      and a.next_attempt_at<=now() and a.admin_agent_billing_review is null
  ) then
    raise exception 'A due charge could not be bound to the reviewed Session. Review the action again.' using errcode='PT409';
  end if;
end;
$$;
revoke all on function private.bind_admin_agent_billing(uuid,jsonb,jsonb) from public, anon, authenticated, service_role;

-- Give the worker the very same authoritative route it just checked, so it
-- does not fall back to separately loaded payment settings or recipients.
create function public.get_admin_agent_billing_dispatch(p_adjustment uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  adjustment public.session_billing_adjustments;
  assignment public.sessions_students;
  session public.sessions;
  route jsonb;
  price jsonb;
  credit_dispatch jsonb;
begin
  select * into adjustment from public.session_billing_adjustments
    where id=p_adjustment and status='processing' for share nowait;
  if not found or adjustment.admin_agent_billing_review is null then
    raise exception 'The reviewed billing adjustment is unavailable.' using errcode='PT409';
  end if;
  if adjustment.kind='session_charge' then
    credit_dispatch := public.get_session_billing_credit_dispatch(adjustment.id);
    if credit_dispatch->>'hold' is not null then
      raise exception using message=credit_dispatch->>'hold', errcode='PT409';
    end if;
  end if;
  select * into assignment from public.sessions_students where id=adjustment.sessions_students_id for share nowait;
  route := private.admin_agent_billing_route(assignment.student_id,adjustment.kind='credit_note',true);
  if route->'routeFingerprint' is distinct from adjustment.admin_agent_billing_review->'routeFingerprint' then
    raise exception 'Payment or invoice recipients changed after approval. Review the adjustment before retrying.' using errcode='PT409';
  end if;
  if adjustment.kind='session_charge' then
    if not public.session_student_is_chargeable(assignment.id) then
      raise exception 'The reviewed Session is no longer chargeable. Review the adjustment before retrying.' using errcode='PT409';
    end if;
    if route#>>'{billing,stripe_customer_id}' is null OR (route#>>'{billing,stripe_customer_id}')
        is distinct from adjustment.admin_agent_billing_review->>'customerId' then
      raise exception 'The billing customer changed after approval. Review the adjustment before retrying.' using errcode='PT409';
    end if;
    select * into session from public.sessions where id=assignment.session_id for share nowait;
    price := private.admin_agent_charge_snapshot(session,assignment.student_id);
    if price is distinct from adjustment.admin_agent_billing_review->'price' then
      raise exception 'The Session charge changed after approval. Review the adjustment before retrying.' using errcode='PT409';
    end if;
  end if;
  return (route - 'routeFingerprint') || jsonb_build_object('studentId',assignment.student_id,'charge',price->'charge',
    'proposalId',adjustment.admin_agent_billing_review->'proposal',
    'prerequisiteCredits',credit_dispatch->'credits',
    'credit',adjustment.admin_agent_billing_review->'credit',
    'session',case when adjustment.kind='session_charge' then jsonb_build_object('id',session.id,
      'start_at',session.start_at,'end_at',session.end_at,'subject_id',price#>>'{session,subjectId}',
      'class_id',session.class_id,'billing_type',session.billing_type) end);
end;
$$;
revoke all on function public.get_admin_agent_billing_dispatch(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_admin_agent_billing_dispatch(uuid) to service_role;

create function private.admin_agent_unbilled_absence_charge(p_session public.sessions, p_student uuid)
returns jsonb language sql set search_path = '' as $$
  select jsonb_build_object(
    'expectedEffect', case when cutoff > now()
      then 'Queue a Session charge for the normal billing cutoff'
      else 'Queue a Session charge eligible for immediate processing' end,
    'charge_cutoff_at', cutoff,
    'estimatedPriceBasis', private.admin_agent_future_price_basis(p_session, p_student),
    'immediateBillingRoute', case when cutoff<=now() then private.admin_agent_due_charge_review(p_session,p_student) end)
  from (select private.session_billing_cutoff_at(p_session.start_at) as cutoff) billing;
$$;
revoke all on function private.admin_agent_unbilled_absence_charge(public.sessions,uuid) from public, anon, authenticated, service_role;

-- Apply the same live-Session rules for ordinary enrolment and approved changes.
CREATE OR REPLACE FUNCTION public.sync_student_sessions_on_enrollment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  sessions_affected INTEGER := 0;
  previous_source TEXT := current_setting('app.sessions_student_assignment_source', TRUE);
BEGIN
  PERFORM set_config('app.sessions_student_assignment_source', 'class_student_sync', TRUE);
  BEGIN
    INSERT INTO public.sessions_students (id, session_id, student_id, created_by)
    SELECT gen_random_uuid(), session.id, NEW.student_id, NEW.enrolled_by
    FROM public.sessions session
    WHERE session.class_id = NEW.class_id
      AND session.start_at >= NEW.enrolled_at
      AND (NEW.unenrolled_at IS NULL OR session.start_at < NEW.unenrolled_at)
      AND session.status = 'ACTIVE' AND session.type <> 'ADMIN_MEETING'
      AND session.calendar_tombstone_until IS NULL AND session.deleted_at IS NULL
    ON CONFLICT (session_id, student_id) DO NOTHING;
    GET DIAGNOSTICS sessions_affected = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.sessions_student_assignment_source', COALESCE(previous_source, ''), TRUE);
    RAISE;
  END;
  PERFORM set_config('app.sessions_student_assignment_source', COALESCE(previous_source, ''), TRUE);
  RAISE NOTICE 'Enrolled student % in % sessions starting from %', NEW.student_id, sessions_affected, NEW.enrolled_at;
  RETURN NEW;
END;
$function$;


-- Keep the native delete/preserve decision and the Agent review on the same
-- history predicate, including retired invoices and superseded adjustments.
create function private.class_unenrolment_retains_booking(assignment public.sessions_students)
returns boolean language sql stable set search_path = '' as $$
  select assignment.planned_absence
    or exists (select 1 from public.invoice_items where sessions_students_id=assignment.id)
    or exists (select 1 from public.session_billing_adjustments where sessions_students_id=assignment.id)
    or exists (
      select 1 from public.tutor_logs tl join public.tutor_logs_student_attendance a on a.tutor_log_id=tl.id
      where tl.session_id=assignment.session_id and a.student_id=assignment.student_id
    )
    or exists (select 1 from public.sessions_students where rescheduled_sessions_students_id=assignment.id);
$$;
revoke all on function private.class_unenrolment_retains_booking(public.sessions_students) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sync_student_sessions_on_unenrollment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_assignment public.sessions_students;
  v_previous_source text := current_setting('app.sessions_student_assignment_source', true);
BEGIN
  IF OLD.unenrolled_at IS NOT DISTINCT FROM NEW.unenrolled_at THEN RETURN NEW; END IF;
  PERFORM set_config('app.sessions_student_assignment_source', 'class_student_sync', true);
  IF NEW.unenrolled_at IS NOT NULL THEN
    FOR v_assignment IN
      SELECT ss.* FROM public.sessions_students ss
      JOIN public.sessions s ON s.id = ss.session_id
      WHERE ss.student_id = NEW.student_id AND s.class_id = NEW.class_id AND s.deleted_at IS NULL
        AND s.start_at >= NEW.unenrolled_at AND s.start_at >= OLD.enrolled_at
        AND (OLD.unenrolled_at IS NULL OR s.start_at < OLD.unenrolled_at)
        AND NOT EXISTS (
          SELECT 1 FROM public.sessions_students original WHERE original.rescheduled_sessions_students_id=ss.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.classes_students other
          WHERE other.id <> NEW.id AND other.student_id = NEW.student_id
            AND other.class_id = NEW.class_id AND s.start_at >= other.enrolled_at
            AND (other.unenrolled_at IS NULL OR s.start_at < other.unenrolled_at)
        )
      FOR UPDATE OF ss
    LOOP
      IF private.class_unenrolment_retains_booking(v_assignment) THEN
        -- Existing replacement arrangements remain intact. Attendance still takes
        -- precedence over credit treatment under the canonical billing policy.
        IF NOT v_assignment.is_rescheduled THEN
          UPDATE public.sessions_students SET
            enrolment_absence_snapshot=COALESCE(enrolment_absence_snapshot,jsonb_build_object(
              'enrolment_id', NEW.id,
              'planned_absence', planned_absence,
              'planned_absence_logged_at', planned_absence_logged_at,
              'planned_absence_logged_by', planned_absence_logged_by,
              'is_credited', is_credited, 'credited_at', credited_at, 'credited_by', credited_by
            )),
            planned_absence=true,
            planned_absence_logged_at=now(), planned_absence_logged_by=NEW.unenrolled_by,
            is_credited=true, credited_at=now(), credited_by=NEW.unenrolled_by
          WHERE id=v_assignment.id;
        END IF;
        PERFORM public.enqueue_session_billing_adjustment(v_assignment.id,NEW.unenrolled_by,
          'admin_discretion','Class enrolment ended before this session');
      ELSE
        DELETE FROM public.sessions_students WHERE id=v_assignment.id;
      END IF;
    END LOOP;
  END IF;
  -- Extending an end date restores missing assignments without overwriting
  -- independently recorded absences, replacements or financial history.
  IF OLD.unenrolled_at IS NOT NULL AND (NEW.unenrolled_at IS NULL OR NEW.unenrolled_at > OLD.unenrolled_at) THEN
    FOR v_assignment IN
      SELECT ss.* FROM public.sessions_students ss
      JOIN public.sessions s ON s.id=ss.session_id
      WHERE ss.student_id=NEW.student_id AND s.class_id=NEW.class_id AND s.deleted_at IS NULL
        AND ss.enrolment_absence_snapshot->>'enrolment_id'=NEW.id::text
        AND s.start_at >= GREATEST(NEW.enrolled_at,OLD.unenrolled_at)
        AND (NEW.unenrolled_at IS NULL OR s.start_at < NEW.unenrolled_at)
      FOR UPDATE OF ss
    LOOP
      UPDATE public.sessions_students SET
        planned_absence=(enrolment_absence_snapshot->>'planned_absence')::boolean,
        planned_absence_logged_at=(enrolment_absence_snapshot->>'planned_absence_logged_at')::timestamptz,
        planned_absence_logged_by=(enrolment_absence_snapshot->>'planned_absence_logged_by')::uuid,
        is_credited=(enrolment_absence_snapshot->>'is_credited')::boolean,
        credited_at=(enrolment_absence_snapshot->>'credited_at')::timestamptz,
        credited_by=(enrolment_absence_snapshot->>'credited_by')::uuid,
        enrolment_absence_snapshot=NULL
      WHERE id=v_assignment.id;
      PERFORM public.enqueue_session_billing_adjustment(v_assignment.id,NEW.unenrolled_by,
        'admin_discretion','Class enrolment end corrected to include this session');
    END LOOP;
    INSERT INTO public.sessions_students(id,session_id,student_id,created_by)
    SELECT gen_random_uuid(),s.id,NEW.student_id,NEW.enrolled_by FROM public.sessions s
    WHERE s.class_id=NEW.class_id AND s.status='ACTIVE' AND s.type <> 'ADMIN_MEETING'
      AND s.calendar_tombstone_until IS NULL AND s.deleted_at IS NULL
      AND s.start_at >= GREATEST(NEW.enrolled_at,OLD.unenrolled_at)
      AND (NEW.unenrolled_at IS NULL OR s.start_at < NEW.unenrolled_at)
    ON CONFLICT(session_id,student_id) DO NOTHING;
  END IF;
  PERFORM set_config('app.sessions_student_assignment_source',COALESCE(v_previous_source,''),true);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.sessions_student_assignment_source',COALESCE(v_previous_source,''),true);
  RAISE;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_student_sessions_on_unenrollment() FROM PUBLIC, anon, authenticated, service_role;

-- A pre-existing future Class assignment can already have an undated native
-- Session grant. Do not add new Student visibility through that held grant.
create function private.check_admin_agent_student_visibility(p_class uuid, p_sessions uuid[])
returns void language plpgsql set search_path = '' as $$
begin
  if p_class is null or cardinality(p_sessions)=0 then return; end if;
  perform 1 from public.classes_staff coverage
  join public.sessions_staff assigned on assigned.staff_id=coverage.staff_id
  join public.sessions session on session.id=assigned.session_id and session.class_id=coverage.class_id
  where coverage.class_id=p_class and session.id=any(p_sessions) and coverage.assigned_at>now()
    and not exists (
      select 1 from public.classes_staff current_coverage
      where current_coverage.class_id=coverage.class_id and current_coverage.staff_id=coverage.staff_id
        and current_coverage.assigned_at<=least(now(),session.start_at)
        and (current_coverage.unassigned_at is null
          or current_coverage.unassigned_at>greatest(now(),session.start_at))
      for share nowait
    )
  order by coverage.id,assigned.id for share of coverage,assigned nowait;
  if found then
    raise exception using message=format(
      'Adding this Student would expose their Session before scheduled Staff coverage starts. Review Class staffing at /classes/%s.',p_class),
      errcode='PT422';
  end if;
end;
$$;
revoke all on function private.check_admin_agent_student_visibility(uuid,uuid[]) from public, anon, authenticated, service_role;

-- Use the same projected weekly schedule and single-row fallback as the
-- ordinary Class and Staff pickers.
create function private.admin_agent_class_weekly_rows(p_class public.classes)
returns table(day_of_week smallint,start_time time,end_time time)
language sql stable set search_path = '' as $$
  with projected as (
    select case when jsonb_typeof(p_class.schedule_rows)='array' then p_class.schedule_rows else '[]'::jsonb end rows
  )
  select slot.day_of_week,slot.start_time,slot.end_time
  from projected cross join lateral jsonb_to_recordset(projected.rows)
    as slot(day_of_week smallint,start_time time,end_time time)
  union all
  select p_class.day_of_week::smallint,nullif(p_class.start_time,'')::time,nullif(p_class.end_time,'')::time
  from projected where jsonb_array_length(projected.rows)=0
    and p_class.day_of_week is not null and p_class.start_time is not null and p_class.end_time is not null;
$$;
revoke all on function private.admin_agent_class_weekly_rows(public.classes) from public, anon, authenticated, service_role;

create function private.admin_agent_class_times_overlap(p_first public.classes,p_second public.classes)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from private.admin_agent_class_weekly_rows(p_first) a
    join private.admin_agent_class_weekly_rows(p_second) b on a.day_of_week=b.day_of_week
      and a.start_time<b.end_time and b.start_time<a.end_time
  );
$$;
revoke all on function private.admin_agent_class_times_overlap(public.classes,public.classes) from public, anon, authenticated, service_role;

create function private.admin_agent_enrolment_review(p_tool text, p_class_id uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  student public.students;
  class public.classes;
  enrolment public.classes_students;
  effective_date date := (p_properties->>'effective_date')::date;
  boundary timestamptz := effective_date::timestamp at time zone 'Australia/Adelaide';
  ending boolean := p_tool = 'unenrol_admin_student';
  affected jsonb := '[]';
  retained jsonb;
  warnings jsonb;
  subject_link jsonb;
  subject_name text;
  linked_subject boolean;
  assignment record;
  billable boolean;
  after_trial boolean;
  current_billing jsonb;
  source_session public.sessions;
begin
  select * into student from public.students where id = (p_properties->>'student_id')::uuid for update nowait;
  if not found or student.deleted_at is not null or (not ending and student.status is distinct from 'ACTIVE') then
    raise exception 'The Student is unavailable for this enrolment change. Review the Student record.' using errcode = 'PT422';
  end if;
  select * into class from public.classes where id = p_class_id for update nowait;
  if not found or class.deleted_at is not null or (not ending and class.status is distinct from 'ACTIVE') then
    raise exception 'The Class is unavailable for this enrolment change. Review the Class record.' using errcode = 'PT422';
  end if;
  if boundary is null then raise exception 'Enter an Adelaide effective date.' using errcode = 'PT422'; end if;

  if ending then
    select * into enrolment from public.classes_students
      where id = (p_properties->>'enrolment_id')::uuid and class_id = class.id and student_id = student.id
      for update;
    if enrolment.unenrolled_at is not null then
      raise exception using message = format(
        'This enrolment has an end recorded for %s Adelaide time. Review the existing enrolment or its correction in /classes/%s.',
        to_char(enrolment.unenrolled_at at time zone 'Australia/Adelaide', 'FMDD Mon YYYY HH24:MI'), class.id
      ), errcode = 'PT422';
    end if;
    select * into enrolment from public.classes_students
      where class_id = class.id and student_id = student.id and (unenrolled_at is null or unenrolled_at > now())
      order by enrolled_at desc limit 1 for update;
    if not found or enrolment.id is distinct from (p_properties->>'enrolment_id')::uuid or enrolment.unenrolled_at is not null then
      raise exception using message = format('Review the existing enrolment or its correction in /classes/%s.', class.id), errcode = 'PT422';
    end if;
    if boundary <= enrolment.enrolled_at or nullif(btrim(p_properties->>'reason'), '') is null then
      raise exception 'Enter an effective end after enrolment began and a reason.' using errcode = 'PT422';
    end if;

    -- Mirror the existing enrolment trigger's affected interval, including any
    -- sessions excluded because a separate enrolment still covers them.
    perform 1 from public.sessions where class_id = class.id order by id for update;
    perform 1 from public.tutor_logs where session_id in (select id from public.sessions where class_id = class.id) order by id for update;
    perform 1 from public.tutor_logs_student_attendance a join public.tutor_logs tl on tl.id=a.tutor_log_id
    join public.sessions s on s.id=tl.session_id
    where s.class_id=class.id and a.student_id=student.id order by a.id for share of a;
    for assignment in
      select ss.id, ss.updated_at, ss.session_id, s.start_at, ss.was_trial, s.billing_type,
        ss.planned_absence, ss.absence_billing_treatment, ss.is_credited, ss.is_rescheduled,
        ss.rescheduled_sessions_students_id, private.class_unenrolment_retains_booking(ss) as preserves_booking,
        exists(select 1 from public.sessions_students source where source.rescheduled_sessions_students_id = ss.id) as is_replacement,
        coalesce(att.attended, false) attended, coalesce(att.trial, false) actual_trial, att.has_log,
        s.status = 'ACTIVE' and s.calendar_tombstone_until is null and s.deleted_at is null as active
      from public.sessions_students ss join public.sessions s on s.id = ss.session_id
      cross join lateral (
        select bool_or(a.attended) attended, bool_or(a.was_trial) trial, count(*) > 0 has_log
        from public.tutor_logs tl join public.tutor_logs_student_attendance a on a.tutor_log_id = tl.id
        where tl.session_id = s.id and a.student_id = student.id
      ) att
      where ss.student_id = student.id and s.class_id = class.id and s.deleted_at is null
        and s.start_at >= greatest(boundary, enrolment.enrolled_at)
        and not exists (
          select 1 from public.classes_students other where other.id <> enrolment.id and other.student_id = student.id
            and other.class_id = class.id and s.start_at >= other.enrolled_at
            and (other.unenrolled_at is null or s.start_at < other.unenrolled_at)
        )
      order by s.start_at, ss.id for update of ss
    loop
      if assignment.is_replacement then
        affected := affected || jsonb_build_array(jsonb_build_object(
          'session',assignment.session_id,'assignment',assignment.id,'start_at',assignment.start_at,
          'version',assignment.updated_at,'isReplacement',true,
          'bookingAction','Keep this independently booked replacement and its existing billing.',
          'billing',jsonb_build_object('expectedEffect','No billing adjustment for this replacement.')));
        continue;
      end if;
      after_trial := case when assignment.is_rescheduled then assignment.was_trial else student.status = 'TRIAL' end;
      if assignment.planned_absence and assignment.absence_billing_treatment = 'charge' and not assignment.attended
        and assignment.active and not coalesce(after_trial,false) and not assignment.actual_trial and assignment.billing_type is not null then
        raise exception using message = format('An explicit keep-charge absence conflicts with this end date. Review Session Details at /sessions/%s and the Class enrolment at /classes/%s before changing anything.', assignment.session_id, class.id), errcode = 'PT422';
      end if;
      billable := public.session_billing_obligation_is_chargeable(assignment.active, assignment.billing_type,
        coalesce(after_trial,false), assignment.actual_trial, assignment.attended, true,
        coalesce(assignment.absence_billing_treatment, 'credit'));
      current_billing := private.admin_agent_session_billing_review(assignment.id, billable);
      if not (current_billing ? 'invoice') then
        select * into source_session from public.sessions s where s.id = assignment.session_id;
        if billable then
          current_billing := current_billing || private.admin_agent_unbilled_absence_charge(source_session,student.id);
        elsif public.session_student_is_chargeable(assignment.id) then
          current_billing := current_billing || jsonb_build_object(
            'removedPriceBasis', private.admin_agent_future_price_basis(source_session,student.id));
        end if;
      end if;
      affected := affected || jsonb_build_array(jsonb_build_object(
        'session', assignment.session_id, 'assignment', assignment.id, 'start_at', assignment.start_at,
        'version', assignment.updated_at, 'attendanceRecorded', assignment.has_log, 'attended', assignment.attended,
        'replacement', assignment.rescheduled_sessions_students_id, 'isReplacement', assignment.is_replacement,
        'bookingAction', case when not assignment.preserves_booking then 'Delete this Session assignment'
          when assignment.is_rescheduled then 'Preserve the existing replacement and original assignment'
          else 'Preserve the assignment history and mark it absent' end,
        'originalTreatment', public.derive_session_absence_billing_treatment(assignment.planned_absence,
          assignment.is_credited, assignment.is_rescheduled, assignment.absence_billing_treatment),
        'billing', current_billing
      ));
    end loop;
    select jsonb_build_object('session', s.id, 'start_at', s.start_at) into retained
      from public.sessions_students ss join public.sessions s on s.id = ss.session_id
      where s.class_id = class.id and ss.student_id = student.id and s.start_at < boundary and s.deleted_at is null
        and s.start_at >= enrolment.enrolled_at
      order by s.start_at desc, s.id limit 1;
  else
    if exists (select 1 from public.classes_students cs where cs.class_id = class.id and cs.student_id = student.id
      and (cs.unenrolled_at is null or cs.unenrolled_at > boundary)) then
      raise exception 'A current or overlapping enrolment already exists. Review the Class roster.' using errcode = 'PT422';
    end if;
    if class.session_type = 'HOMEWORK_HELP' or effective_date > class.session_end_date then
      raise exception 'This Class does not accept an enrolment on that date.' using errcode = 'PT422';
    end if;
    perform 1 from public.sessions where class_id = class.id order by id for update nowait;
    -- Match the ordinary selector: a current or later Session date, or the
    -- Adelaide date of the most recent eligible Session that already started.
    if not exists (
      select 1 from public.sessions s
      where s.class_id=class.id and s.status='ACTIVE' and s.type<>'ADMIN_MEETING'
        and s.deleted_at is null and s.calendar_tombstone_until is null
        and (s.start_at at time zone 'Australia/Adelaide')::date=effective_date
        and (effective_date >= (now() at time zone 'Australia/Adelaide')::date OR s.start_at=(
          select max(previous.start_at) from public.sessions previous
          where previous.class_id=class.id and previous.status='ACTIVE' and previous.type<>'ADMIN_MEETING'
            and previous.deleted_at is null and previous.calendar_tombstone_until is null
            and previous.start_at<=now()
        ))
    ) then
      raise exception using message=format(
        'Choose a Session date offered in the Class enrolment at /classes/%s.',class.id), errcode='PT422';
    end if;
    -- Tutor Log writes first lock attendance and then its booking for billing.
    -- Review the same records in that order and report any contention.
    perform 1 from public.tutor_logs tl join public.sessions s on s.id=tl.session_id
      where s.class_id=class.id and s.start_at>=boundary order by tl.id for share of tl nowait;
    perform 1 from public.tutor_logs_student_attendance a join public.tutor_logs tl on tl.id=a.tutor_log_id
      join public.sessions s on s.id=tl.session_id where s.class_id=class.id and s.start_at>=boundary
        and a.student_id=student.id order by a.id for share of a nowait;
    perform 1 from public.sessions_students a join public.sessions s on s.id=a.session_id
      where s.class_id=class.id and s.start_at>=boundary and a.student_id=student.id order by a.id for share of a nowait;
    select coalesce(jsonb_agg(jsonb_build_object('session', s.id, 'start_at', s.start_at,
      'billable', eligibility.billable, 'existingAssignment', ss.id,
      'existingVersion', ss.updated_at, 'plannedAbsence', ss.planned_absence, 'attendance', attendance.records,
      'absenceTreatment', public.derive_session_absence_billing_treatment(ss.planned_absence,ss.is_credited,
        ss.is_rescheduled,ss.absence_billing_treatment),
      'billingTiming', case when eligibility.billable and ss.id is null and s.start_at <= now()
        then 'Queue late-enrolment charge now'
        when eligibility.billable and ss.id is null then 'Eligible for future billing'
        when eligibility.billable then 'Retain the existing assignment under its current billing rule'
        else 'Ineligible for billing under current attendance and absence treatment' end,
      'futurePriceBasis', case when eligibility.billable then coalesce(
        case when ss.id is null then private.admin_agent_require_late_booking_review(s.start_at,'/classes/' || class.id) end,
        private.admin_agent_future_price_basis(s,student.id)) end,
      'immediateBillingRoute',case when eligibility.billable and ss.id is null and s.start_at <= now()
        then private.admin_agent_due_charge_review(s,student.id) end
      ) order by s.start_at, s.id), '[]')
    into affected from public.sessions s left join public.sessions_students ss on ss.session_id = s.id and ss.student_id = student.id
    cross join lateral (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'attended',a.attended,'wasTrial',a.was_trial)
      order by a.id),'[]') as records,coalesce(bool_or(a.attended),false) attended,coalesce(bool_or(a.was_trial),false) trial
      from public.tutor_logs tl
      join public.tutor_logs_student_attendance a on a.tutor_log_id=tl.id
      where tl.session_id=s.id and a.student_id=student.id
    ) attendance
    cross join lateral (select case when ss.id is not null then public.session_student_is_chargeable(ss.id)
      else public.session_billing_obligation_is_chargeable(true,s.billing_type,student.status='TRIAL',
        attendance.trial,attendance.attended,false,null) end billable) eligibility
    where s.class_id = class.id and s.start_at >= boundary and s.status = 'ACTIVE' and s.type <> 'ADMIN_MEETING'
      and s.calendar_tombstone_until is null and s.deleted_at is null;
    perform private.check_admin_agent_student_visibility(class.id,array(
      select (entry->>'session')::uuid from jsonb_array_elements(affected) entry
      where entry->>'existingAssignment' is null
    ));
    if class.subject_id is not null then
      select name into subject_name from public.subjects where id=class.subject_id for share;
      perform 1 from public.students_subjects link
      where link.student_id=student.id and link.subject_id=class.subject_id for share;
      linked_subject := found;
      subject_link := jsonb_build_object('subjectId',class.subject_id,'subject',subject_name,'effect',
        case when linked_subject then 'Retain the existing Student Subject link.'
          else 'Add the Subject to the Student’s linked Subjects now. This link remains after Class enrolment ends.' end);
    end if;
    -- Review all other current or scheduled placements. A Class that did
    -- not overlap originally can become a conflict during a timetable edit.
    perform 1 from public.classes other
    join public.classes_students coverage on coverage.class_id=other.id
    where other.id<>class.id and coverage.student_id=student.id
    order by other.id, coverage.id for share of other, coverage nowait;
    select jsonb_agg(jsonb_build_object('classId',other.id,
      'class',coalesce(other.short_name,other.long_name,other.cohort_label,'Class'),
      'sameSubject',same_subject,'timeConflict',overlap_found) order by other.id)
    into warnings
    from public.classes other
    cross join lateral (select other.subject_id=class.subject_id as same_subject,
      private.admin_agent_class_times_overlap(class,other) as overlap_found) conflict
    where other.id<>class.id and other.deleted_at is null and (same_subject or overlap_found)
      and exists (select 1 from public.classes_students coverage where coverage.class_id=other.id
        and coverage.student_id=student.id and (coverage.unenrolled_at is null or coverage.unenrolled_at>now()));
  end if;
  if jsonb_array_length(affected) > 50 or octet_length(affected::text) > 16000 then
    raise exception 'Too many affected Sessions for one Agent review. Use the Class enrolment workflow.' using errcode = 'PT422';
  end if;
  return jsonb_build_object('title', coalesce(class.short_name, class.long_name, 'Class'),
    'href', '/classes/' || class.id, 'student', concat_ws(' ', student.first_name, student.last_name),
    'effective_date', effective_date, 'enrolment', enrolment.id, 'enrolled_at', enrolment.enrolled_at,
    'notifications', 'Normal in-app and mobile push enrolment notifications may be sent to this Student.',
    'futureBilling', case when ending then 'End enrolment-derived billing from the effective date, preserving payable attendance and protected history'
      else 'Eligible Sessions can be billed under existing Class and Student pricing rules' end,
    'lastRetainedSession', retained, 'affectedSessions', affected,'placementWarnings',warnings,'subjectLink',subject_link);
exception when lock_not_available then
  raise exception 'Class enrolment or attendance is being updated. Reload and request a fresh proposal.' using errcode='PT409';
end;
$$;
revoke all on function private.admin_agent_enrolment_review(text,uuid,jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_staff_absence_review(p_staff_id uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  subject public.staff;
  replacement public.staff;
  assignment public.sessions_staff;
  session public.sessions;
  operation jsonb;
  entries jsonb := '[]';
  roster jsonb;
begin
  if jsonb_typeof(p_properties->'operations') is distinct from 'array'
    or jsonb_array_length(p_properties->'operations') not between 1 and 20
    or (select count(distinct (op->>'original_sessions_staff_id')::uuid) from jsonb_array_elements(p_properties->'operations') op)
      <> jsonb_array_length(p_properties->'operations') then
    raise exception 'Select distinct Staff assignments.' using errcode = 'PT422';
  end if;
  perform 1 from public.staff where id = p_staff_id or id in (
    select (op->>'replacement_staff_id')::uuid from jsonb_array_elements(p_properties->'operations') op
  ) order by id for share;
  select * into subject from public.staff where id = p_staff_id and status = 'ACTIVE';
  if not found then raise exception 'The original Staff member is unavailable.' using errcode = 'PT422'; end if;
  perform 1 from public.sessions s where id in (
    select sf.session_id from public.sessions_staff sf join jsonb_array_elements(p_properties->'operations') op on
      sf.id = (op->>'original_sessions_staff_id')::uuid
  ) order by id for update;
  for operation in select op from jsonb_array_elements(p_properties->'operations') op order by (op->>'original_sessions_staff_id')::uuid loop
    select * into assignment from public.sessions_staff where id = (operation->>'original_sessions_staff_id')::uuid
      and staff_id = p_staff_id for update;
    if not found then raise exception 'A Staff assignment is unavailable.' using errcode = 'PT422'; end if;
    select * into session from public.sessions where id = assignment.session_id;
    if not found or session.status <> 'ACTIVE' or session.calendar_tombstone_until is not null or session.deleted_at is not null then
      raise exception 'An inactive or cancelled Session cannot be changed.' using errcode = 'PT422';
    end if;
    if assignment.planned_absence or assignment.is_swapped then
      select st.* into replacement from public.sessions_staff other
        join public.staff st on st.id = other.staff_id where other.id = assignment.swapped_sessions_staff_id;
      raise exception using message = format(
        'A Staff absence is recorded.%s For an existing absence or swap, use Staff in Session Details at /sessions/%s.',
        case when replacement.id is null then '' else
          format(' The recorded replacement is %s at /staff/%s.', concat_ws(' ', replacement.first_name, replacement.last_name), replacement.id)
        end, session.id
      ), errcode = 'PT422';
    end if;
    perform 1 from public.tutor_logs where session_id = session.id order by id for update;
    if exists (
      select 1 from public.tutor_logs tl join public.tutor_logs_staff_attendance a on a.tutor_log_id = tl.id
        where tl.session_id = session.id and a.staff_id = p_staff_id
    ) then
      raise exception using message = format('Attendance and pay inputs already exist. Review Staff in Session Details at /sessions/%s.', session.id), errcode = 'PT422';
    end if;
    replacement := null;
    if operation->>'action' = 'swap' then
      select * into replacement from public.staff where id = (operation->>'replacement_staff_id')::uuid and status = 'ACTIVE';
      if not found or replacement.id = p_staff_id or exists (
        select 1 from public.sessions_staff sf where sf.session_id = session.id and sf.staff_id = replacement.id
      ) then
        raise exception 'The replacement is inactive, unavailable or already assigned.' using errcode = 'PT422';
      end if;
      if exists (
        select 1 from public.tutor_logs tl join public.tutor_logs_staff_attendance a on a.tutor_log_id = tl.id
          where tl.session_id = session.id and a.staff_id = replacement.id
      ) then
        raise exception using message = format(
          'The replacement has recorded attendance or pay inputs. Review Staff in Session Details at /sessions/%s.', session.id
        ), errcode = 'PT422';
      end if;
    elsif operation->>'action' is distinct from 'log' then
      raise exception 'Choose log-only or swap.' using errcode = 'PT422';
    end if;
    perform 1 from public.sessions_staff sf where sf.session_id = session.id order by id for share;
    select coalesce(jsonb_agg(jsonb_build_object('staff', concat_ws(' ', st.first_name, st.last_name), 'role', sf.type,
      'staffId', sf.staff_id, 'assignmentId', sf.id) order by sf.id), '[]') into roster
    from public.sessions_staff sf join public.staff st on st.id = sf.staff_id
    where sf.session_id = session.id and not sf.planned_absence and sf.id <> assignment.id;
    entries := entries || jsonb_build_array(jsonb_build_object(
      'session', session.id, 'start_at', session.start_at, 'assignment', assignment.id, 'version', assignment.updated_at,
      'role', assignment.type, 'remainingCoverage', roster, 'replacementStaffId', replacement.id, 'replacement',
      case when replacement.id is not null then concat_ws(' ', replacement.first_name, replacement.last_name) end,
      'notifications', case when replacement.id is not null
        then 'Normal in-app and mobile push assignment notifications may be sent to the replacement Staff member.' end));
  end loop;
  return jsonb_build_object('title', concat_ws(' ', subject.first_name, subject.last_name),
    'href', '/staff/' || p_staff_id, 'affectedSessions', entries,
    'pay', 'The Session staffing is updated. Actual attendance and the ordinary payroll workflow determine pay.');
end;
$$;
revoke all on function private.admin_agent_staff_absence_review(uuid,jsonb) from public, anon, authenticated, service_role;

create function private.admin_agent_student_absence_review(p_student_id uuid, p_properties jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  student public.students;
  assignment public.sessions_students;
  source public.sessions;
  replacement public.sessions;
  original_billing jsonb;
  notification_staff jsonb;
  operation jsonb;
  treatment text;
  recommended text := case p_properties->>'notice'
    when 'late' then 'charge' when 'extended' then 'credit' when 'declined' then 'credit' end;
  attended boolean;
  trial_attendance boolean;
  replacement_trial boolean;
  replacement_attended boolean;
  original_attendance jsonb;
  replacement_attendance jsonb;
  replacement_is_chargeable boolean;
  billable boolean;
  existing_treatment text;
  saved_replacement uuid;
  saved_billing text;
  entries jsonb := '[]';
begin
  if jsonb_typeof(p_properties->'operations') is distinct from 'array'
    or jsonb_array_length(p_properties->'operations') not between 1 and 20
    or (select count(distinct (op->>'original_sessions_students_id')::uuid) from jsonb_array_elements(p_properties->'operations') op)
      <> jsonb_array_length(p_properties->'operations')
    or exists (select 1 from jsonb_array_elements(p_properties->'operations') op
      where op->>'target_session_id' is not null group by (op->>'target_session_id')::uuid having count(*) > 1)
    or coalesce(p_properties->>'notice', '') not in ('unspecified','late','extended','declined') then
    raise exception 'Choose distinct original and replacement assignments and a valid absence reason.' using errcode = 'PT422';
  end if;
  select * into student from public.students where id = p_student_id and deleted_at is null for update;
  if not found then raise exception 'The Student is unavailable.' using errcode = 'PT422'; end if;
  perform 1 from public.sessions where id in (
    select ss.session_id from public.sessions_students ss join jsonb_array_elements(p_properties->'operations') op
      on ss.id = (op->>'original_sessions_students_id')::uuid
    union select (op->>'target_session_id')::uuid from jsonb_array_elements(p_properties->'operations') op
  ) order by id for update;
  for operation in select op from jsonb_array_elements(p_properties->'operations') op order by (op->>'original_sessions_students_id')::uuid loop
    select * into assignment from public.sessions_students where id = (operation->>'original_sessions_students_id')::uuid
      and student_id = student.id for update;
    if not found then raise exception 'An original assignment is unavailable.' using errcode = 'PT422'; end if;
    select * into source from public.sessions where id = assignment.session_id;
    if source.status <> 'ACTIVE' or source.deleted_at is not null or source.calendar_tombstone_until is not null then
      raise exception 'An inactive or cancelled Session cannot be changed.' using errcode = 'PT422';
    end if;
    if assignment.planned_absence or assignment.is_rescheduled then
      existing_treatment := public.derive_session_absence_billing_treatment(assignment.planned_absence,
        assignment.is_credited, assignment.is_rescheduled, assignment.absence_billing_treatment);
      select a.session_id into saved_replacement from public.sessions_students a
        where a.id = assignment.rescheduled_sessions_students_id;
      select string_agg(outcome.description, ' ' order by outcome.position) into saved_billing from (
        (select 1 as position, format('Invoice status: %s at /invoices/%s.', i.status, i.id) as description
          from public.invoice_items line join public.invoices i on i.id = line.invoice_id
          where line.sessions_students_id = assignment.id and line.line_kind in ('session_charge','restoration_charge')
            and line.deleted_at is null and i.deleted_at is null
          order by line.created_at desc, line.id desc limit 1)
        union all
        (select 2 as position, format('Latest adjustment: %s (%s).', replace(a.kind::text,'_',' '), a.status)
          from public.session_billing_adjustments a where a.sessions_students_id = assignment.id
          order by a.created_at desc, a.id desc limit 1)
      ) outcome;
      raise exception using message = format(
        'A Student absence is recorded. %s%s%s Use Manage absence in Session Details at /sessions/%s to review or correct the existing absence.',
        case existing_treatment when 'charge' then 'The original charge was kept.'
          when 'credit' then 'The original charge was waived or requested for credit.' else 'The original billing decision is unavailable.' end,
        case when saved_replacement is null then '' else format(' The recorded replacement is at /sessions/%s.', saved_replacement) end,
        case when saved_billing is null then '' else ' ' || saved_billing end, source.id
      ), errcode = 'PT422';
    end if;
    treatment := operation->>'billing_treatment';
    if coalesce(treatment, '') not in ('charge', 'credit') then
      raise exception 'Choose whether to keep or waive the original charge.' using errcode = 'PT422';
    end if;
    if recommended is not null and treatment <> recommended and operation->>'target_session_id' is null
      and nullif(btrim(operation->>'reason_note'), '') is null then
      raise exception 'Give a reason for overriding the default treatment.' using errcode = 'PT422';
    end if;

    replacement := null;
    if operation->>'target_session_id' is not null then
      select * into replacement from public.sessions where id = (operation->>'target_session_id')::uuid;
      if not found or replacement.id = source.id or replacement.start_at is null or replacement.start_at <= now()
        or replacement.status <> 'ACTIVE' or replacement.calendar_tombstone_until is not null or replacement.deleted_at is not null
        or not (case when replacement.type = 'HOMEWORK_HELP' then replacement.billing_type is null
          else treatment = 'credit' and replacement.type <> 'TRIAL_SESSION' and replacement.billing_type is not null
            and replacement.class_id is not null and replacement.class_id is distinct from source.class_id
            and coalesce(replacement.subject_id, (select c.subject_id from public.classes c where c.id = replacement.class_id)) =
              coalesce(source.subject_id, (select c.subject_id from public.classes c where c.id = source.class_id))
          end is true)
        or exists (select 1 from public.sessions_students where session_id = replacement.id and student_id = student.id) then
        raise exception 'Choose an available replacement under the current Session rules.' using errcode = 'PT422';
      end if;
      perform private.check_admin_agent_student_visibility(replacement.class_id,array[replacement.id]);
    end if;

    -- DEV-248 protects an outstanding credit on a previously detached paid replacement.
    if replacement.id is not null and replacement.type <> 'HOMEWORK_HELP' then
      perform 1 from public.domain_events event
      cross join lateral jsonb_array_elements_text(event.payload->'billing_adjustment_ids') adjustment_id(value)
      join public.session_billing_adjustments adjustment on adjustment.id = adjustment_id.value::uuid
      where event.event_name='session.student_absence_billing_decided' and event.subject_id=source.id
        and event.payload->>'assignment_id'=assignment.id::text and adjustment.kind='credit_note'
        and adjustment.status in ('pending','processing','retryable','failed')
        and adjustment.sessions_students_id<>assignment.id
        and adjustment.sessions_students_id is distinct from assignment.rescheduled_sessions_students_id
      order by adjustment.id for share of adjustment;
      if found then
        raise exception using message=format(
          'A previous replacement credit must settle before booking another paid replacement. Review Session Details at /sessions/%s.',source.id
        ), errcode='PT422';
      end if;
    end if;

    perform 1 from public.tutor_logs where session_id in (source.id,replacement.id) order by id for update nowait;
    perform 1 from public.tutor_logs_student_attendance a join public.tutor_logs tl on tl.id=a.tutor_log_id
      where tl.session_id=replacement.id and a.student_id=student.id order by a.id for share of a nowait;
    select coalesce(bool_or(a.attended),false),coalesce(bool_or(a.was_trial),false),
      coalesce(jsonb_agg(jsonb_build_object('record',a.id,'attended',a.attended,'wasTrial',a.was_trial) order by a.id),'[]')
      into replacement_attended,replacement_trial,replacement_attendance
    from public.tutor_logs tl join public.tutor_logs_student_attendance a on a.tutor_log_id=tl.id
    where tl.session_id=replacement.id and a.student_id=student.id;
    replacement_is_chargeable := public.session_billing_obligation_is_chargeable(replacement.id is not null,
      replacement.billing_type,student.status='TRIAL',replacement_trial,replacement_attended,false,null);
    perform 1 from public.tutor_logs_student_attendance a join public.tutor_logs tl on tl.id = a.tutor_log_id
      where tl.session_id = source.id and a.student_id = student.id order by a.id for share of a nowait;
    select coalesce(bool_or(a.attended), false), coalesce(bool_or(a.was_trial), false),
      coalesce(jsonb_agg(jsonb_build_object('record',a.id,'attended',a.attended,'wasTrial',a.was_trial) order by a.id),'[]')
      into attended, trial_attendance, original_attendance
      from public.tutor_logs tl join public.tutor_logs_student_attendance a on a.tutor_log_id = tl.id
      where tl.session_id = source.id and a.student_id = student.id;
    billable := public.session_billing_obligation_is_chargeable(true, source.billing_type, student.status = 'TRIAL',
      trial_attendance, attended, true, treatment);
    original_billing := private.admin_agent_session_billing_review(assignment.id, billable);
    if replacement_is_chargeable and original_billing ? 'creditNote' then
      -- DEV-248 creates a dependency for a newly queued credit. A pre-existing
      -- credit cannot be bound to this replacement through that workflow.
      raise exception using message=format(
        'The original already has a credit. Review it at /invoices/%s before booking a paid replacement in Session Details at /sessions/%s.',
        original_billing->>'invoice',source.id
      ),errcode='PT422';
    end if;
    if not original_billing ? 'invoice' then
      if billable then
        original_billing := original_billing || private.admin_agent_unbilled_absence_charge(source, student.id);
      elsif public.session_student_is_chargeable(assignment.id) then
        original_billing := original_billing || jsonb_build_object(
          'waivedPriceBasis', private.admin_agent_future_price_basis(source, student.id));
      end if;
    end if;
    perform 1 from public.sessions_staff a where a.session_id=source.id order by a.id for share;
    select coalesce(jsonb_agg(jsonb_build_object('staff',s.id,'name',concat_ws(' ',s.first_name,s.last_name))
      order by s.id),'[]') into notification_staff
      from public.staff s where exists (
        select 1 from public.sessions_staff a where a.session_id=source.id and a.staff_id=s.id
      );
    entries := entries || jsonb_build_array(jsonb_build_object(
      'session', source.id, 'assignment', assignment.id, 'version', assignment.updated_at, 'start_at', source.start_at,
      'attendance',case when jsonb_array_length(original_attendance)=0
        then to_jsonb('No Tutor Log attendance recorded'::text) else original_attendance end,
      'defaultTreatment', coalesce(recommended, 'Operator choice'),
      'treatment', treatment, 'overrideReason', operation->>'reason_note',
      'replacementSession', replacement.id, 'replacement_start_at', replacement.start_at,
      'replacementAttendance',case when replacement.id is not null then
        case when jsonb_array_length(replacement_attendance)=0
          then to_jsonb('No Tutor Log attendance recorded'::text) else replacement_attendance end end,
      'replacementBilling', case when replacement.id is null then 'None' when replacement.type = 'HOMEWORK_HELP' then 'Free Homework Help'
        when not replacement_is_chargeable then 'The replacement assignment is ineligible for billing under the current Trial and attendance rules'
        else 'Paid replacement under current Session pricing rules' end,
      'originalBilling', original_billing,
      'notificationStaff',notification_staff,
      'notifications','Normal in-app and mobile push absence notifications may be sent to this Student and the assigned Staff.',
      'replacementCharge', case when replacement_is_chargeable
        then private.admin_agent_unbilled_absence_charge(replacement, student.id) ||
          case when not billable and original_billing ? 'expectedAdjustmentCents' then
            '{"expectedEffect":"Queue the replacement charge. It waits for the original credit and the normal billing cutoff."}'::jsonb
          else '{}'::jsonb end end
    ));
  end loop;
  return jsonb_build_object('title', concat_ws(' ', student.first_name, student.last_name),
    'href', '/sessions/' || (entries->0->>'session'), 'affectedSessions', entries,
    'reasonCategory',case p_properties->>'notice'
      when 'extended' then 'extended_absence' when 'late' then 'admin_discretion' else 'approved_absence' end,
    'attendanceDecision', 'Log a planned absence. Recorded attendance continues to govern billing.');
exception when lock_not_available then
  raise exception 'Session attendance is being updated. Refresh Session Details and request a fresh absence review.' using errcode='PT409';
end;
$$;
revoke all on function private.admin_agent_student_absence_review(uuid,jsonb) from public, anon, authenticated, service_role;

create function private.apply_admin_agent_attendance(
  p_tool text, p_target uuid, p_properties jsonb, p_review jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := admin_operations.assert_actor();
  result jsonb;
  operations jsonb;
  effective_at timestamptz;
  record_id uuid := p_target;
  adjustment_ids uuid[] := '{}';
  superseded_adjustment_ids uuid[] := '{}';
  reviewed_assignments uuid[];
  previous_adjustments jsonb;
  reason text := p_properties->>'reason';
begin
  case p_tool
    when 'enrol_admin_student' then
      effective_at := (p_properties->>'effective_date')::date::timestamp at time zone 'Australia/Adelaide';
      record_id := public.enroll_student_in_class(p_target, (p_properties->>'student_id')::uuid, effective_at, actor);
      adjustment_ids := array(
        select a.id from jsonb_array_elements(p_review->'affectedSessions') entry
        join public.sessions_students assignment on assignment.session_id = (entry->>'session')::uuid
          and assignment.student_id = (p_properties->>'student_id')::uuid
        join public.session_billing_adjustments a on a.sessions_students_id = assignment.id
          and a.reason_category = 'late_enrolment'
        where entry->>'existingAssignment' is null order by a.id
      );
    when 'unenrol_admin_student' then
      effective_at := (p_properties->>'effective_date')::date::timestamp at time zone 'Australia/Adelaide';
      record_id := (p_properties->>'enrolment_id')::uuid;
      reviewed_assignments := array(
        select (entry->>'assignment')::uuid from jsonb_array_elements(p_review->'affectedSessions') entry
        where entry->'isReplacement' is distinct from 'true'::jsonb
      );
      select coalesce(jsonb_object_agg(a.id,to_jsonb(a)),'{}') into previous_adjustments
      from public.session_billing_adjustments a where a.sessions_students_id=any(reviewed_assignments);
      adjustment_ids := public.end_student_class_enrolment((p_properties->>'student_id')::uuid,
        p_target, effective_at, actor, jsonb_build_object('type','doc','content',jsonb_build_array(
          jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',reason)))
        )));
      -- The native function returns all queued work for the Class. Only this
      -- end's created or changed adjustments belong to its receipt and dispatch.
      adjustment_ids := array(
        select a.id from public.session_billing_adjustments a where a.id=any(adjustment_ids)
          and a.sessions_students_id=any(reviewed_assignments)
          and to_jsonb(a) is distinct from previous_adjustments->a.id::text
        order by a.id
      );
    when 'log_admin_staff_absence' then
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'staff_id', p_target, 'original_sessions_staff_id', op->'original_sessions_staff_id',
        'action', op->'action', 'replacement_staff_id', op->'replacement_staff_id'
      ))) into operations from jsonb_array_elements(p_properties->'operations') op;
      result := public.log_staff_absences(operations, actor);
    when 'log_admin_student_absence' then
      select jsonb_agg(jsonb_build_object(
        'student_id', p_target, 'original_sessions_students_id', op->'original_sessions_students_id',
        'mode', 'log', 'billing_treatment', op->'billing_treatment', 'target_session_id', op->'target_session_id',
        'reason_note', op->'reason_note',
        'expected_updated_at', reviewed->'version',
        'policy_override', reviewed->>'defaultTreatment' in ('charge','credit')
          and reviewed->>'defaultTreatment' <> op->>'billing_treatment' and op->>'target_session_id' is null
      )) into operations from jsonb_array_elements(p_properties->'operations') op
      join jsonb_array_elements(p_review->'affectedSessions') reviewed
        on (reviewed->>'assignment')::uuid = (op->>'original_sessions_students_id')::uuid;
      if jsonb_array_length(operations) is distinct from jsonb_array_length(p_properties->'operations')
        or jsonb_array_length(operations) is distinct from jsonb_array_length(p_review->'affectedSessions') then
        raise exception 'The absence assignments no longer match this review.' using errcode='PT409';
      end if;
      result := public.save_student_absence_decisions(operations, actor, p_review->>'reasonCategory', null);
      adjustment_ids := array(select value::uuid from jsonb_array_elements_text(result->'billing_adjustment_ids'));
    else
      raise exception 'Unknown attendance operation' using errcode = '22023';
  end case;
  if p_tool in ('unenrol_admin_student','log_admin_student_absence') then
    select coalesce(array_agg(distinct a.id order by a.id),'{}') into superseded_adjustment_ids
    from jsonb_array_elements(p_review->'affectedSessions') reviewed
    cross join lateral jsonb_array_elements(case p_tool when 'unenrol_admin_student'
      then reviewed#>'{billing,existingAdjustments}' else reviewed#>'{originalBilling,existingAdjustments}' end) receipt
    join public.session_billing_adjustments a on a.id=(receipt->>'id')::uuid
      and a.sessions_students_id=(reviewed->>'assignment')::uuid
    where receipt->>'status' in ('pending','retryable') and a.status='superseded';
  end if;
  if result is not null and result->'success' is distinct from 'true'::jsonb then
    raise exception using message = coalesce(result->>'error', 'The attendance change could not be applied.'), errcode = 'PT422';
  end if;
  return jsonb_build_object('record', jsonb_build_object('id', record_id), 'href', p_review->'href',
    'operationalResult', coalesce(result, jsonb_build_object('saved', true)),
    'billingAdjustmentIds', adjustment_ids,
    'supersededBillingAdjustmentIds', superseded_adjustment_ids,
    'billing', case when p_tool = 'log_admin_staff_absence' then 'Staffing saved. Pay follows payroll and recorded attendance.'
      when p_tool = 'enrol_admin_student' and cardinality(adjustment_ids) = 0 then 'Enrolment saved. Future Session eligibility follows billing policy.'
      when cardinality(adjustment_ids) = 0 and cardinality(superseded_adjustment_ids) > 0
        then 'Saved. Previously queued billing adjustments were superseded.'
      when cardinality(adjustment_ids) = 0 then 'Saved. No invoice adjustment required.'
      else 'Saved. Billing adjustments queued.' end);
end;
$$;
revoke all on function private.apply_admin_agent_attendance(text,uuid,jsonb,jsonb) from public, anon, authenticated, service_role;

-- Explain the local prerequisite state and identify the effective issued credit
-- the worker must verify before enabling new collection at the provider.
CREATE FUNCTION private.session_billing_credit_prerequisites(p_adjustment uuid)
RETURNS TABLE(dependency_id uuid, dependency_ready boolean, provider_credit jsonb, hold text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT dependency.id, dependency.status IN ('succeeded','superseded'),
    CASE WHEN obligation.payable THEN NULL ELSE issued.provider_credit END,
    CASE
      WHEN dependency.status='failed' THEN 'Held. A required billing adjustment needs reconciliation.'
      WHEN obligation.payable THEN CASE WHEN dependency.status='superseded' THEN
        'The original booking remains payable after its required credit was superseded. Review Billing Adjustments before collecting the replacement charge.'
        ELSE 'The original booking is payable again despite its earlier credit. Review Billing Adjustments before collecting the replacement charge.' END
      WHEN live_source.invoice_status IN ('uncollectible','disputed') THEN
        format('The original invoice is %s. Review Billing Adjustments before collecting the replacement charge.',live_source.invoice_status)
      WHEN issued.provider_credit IS NOT NULL THEN NULL
      WHEN EXISTS (
        SELECT 1 FROM public.credit_notes credit
        WHERE credit.billing_adjustment_id=dependency.id
          AND (credit.status='void' OR credit.voided_at IS NOT NULL)
      ) THEN 'A required credit was voided. Review Billing Adjustments before collecting the replacement charge.'
      WHEN (live_source.item).id IS NOT NULL THEN
        'The current original charge still requires credit. Review Billing Adjustments before collecting the replacement charge.'
    END
  FROM public.session_billing_adjustments adjustment
  JOIN public.session_billing_adjustments dependency
    ON dependency.id IN (adjustment.depends_on_adjustment_id, adjustment.additional_dependency_id)
  CROSS JOIN LATERAL (select dependency.status IN ('succeeded','superseded')
    and public.session_student_is_chargeable(dependency.sessions_students_id) as payable) obligation
  LEFT JOIN LATERAL (
    SELECT line AS item, invoice.currency, invoice.status AS invoice_status
    FROM public.invoice_items line
    JOIN public.invoices invoice ON invoice.id=line.invoice_id
    WHERE dependency.status IN ('succeeded','superseded') AND line.sessions_students_id=dependency.sessions_students_id
      AND line.line_kind IN ('session_charge','restoration_charge') AND NOT line.is_fee AND NOT line.is_subsidy
      AND line.amount_cents>0 AND line.deleted_at IS NULL
      AND invoice.deleted_at IS NULL AND invoice.status IN ('draft','open','paid','uncollectible','disputed')
    ORDER BY line.created_at DESC, line.id DESC
    LIMIT 1
  ) live_source ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object('creditNoteId',credit.stripe_credit_note_id,'invoiceId',invoice.stripe_invoice_id,
      'amountCents',credit.amount_cents,'currency',lower(credit.currency)) provider_credit
    FROM public.credit_notes credit
    JOIN public.invoice_items source ON source.id=credit.source_invoice_item_id AND source.invoice_id=credit.invoice_id
    JOIN public.invoices invoice ON invoice.id=credit.invoice_id
    WHERE obligation.payable IS DISTINCT FROM true AND credit.status='issued' AND credit.voided_at IS NULL
      AND NOT coalesce(live_source.invoice_status IN ('uncollectible','disputed'),false)
      AND source.id=coalesce((live_source.item).id,dependency.source_invoice_item_id)
      AND upper(credit.currency)=upper(coalesce(live_source.currency,dependency.currency))
      AND credit.amount_cents>=CASE
        WHEN (live_source.item).id IS NOT NULL AND (live_source.item).id IS DISTINCT FROM dependency.source_invoice_item_id
        THEN (live_source.item).amount_cents+coalesce((
          SELECT sum(fee.amount_cents) FROM private.session_billing_credit_fees(live_source.item) fee
        ),0)
        ELSE dependency.amount_cents END
    ORDER BY (credit.billing_adjustment_id=dependency.id) DESC NULLS LAST, credit.id
    LIMIT 1
  ) issued ON true
  WHERE adjustment.id=p_adjustment AND dependency.kind='credit_note';
$$;
REVOKE ALL ON FUNCTION private.session_billing_credit_prerequisites(uuid) FROM public, anon, authenticated, service_role;

-- A dispatcher must get the hold and the exact credit references from the
-- same MVCC snapshot, even when a credit webhook is updating the ledger.
CREATE FUNCTION public.get_session_billing_credit_dispatch(p_adjustment uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'hold', coalesce(
      min(prerequisite.hold),
      CASE WHEN NOT bool_and(prerequisite.dependency_ready) THEN
        'A required billing adjustment has not yet completed. Review Billing Adjustments.'
      END
    ),
    'credits', coalesce(jsonb_agg(prerequisite.provider_credit ORDER BY prerequisite.dependency_id)
      FILTER (WHERE prerequisite.provider_credit IS NOT NULL),'[]')
  )
  FROM private.session_billing_credit_prerequisites(p_adjustment) prerequisite;
$$;
REVOKE ALL ON FUNCTION public.get_session_billing_credit_dispatch(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_session_billing_credit_dispatch(uuid) TO service_role;

CREATE FUNCTION public.session_billing_credit_prerequisite_hold(p_adjustment uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT prerequisite.hold
  FROM private.session_billing_credit_prerequisites(p_adjustment) prerequisite
  WHERE prerequisite.hold IS NOT NULL
  ORDER BY prerequisite.dependency_id
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.session_billing_credit_prerequisite_hold(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.session_billing_credit_prerequisite_hold(uuid) TO service_role;

CREATE FUNCTION public.get_admin_agent_billing_credit_holds(p_adjustments uuid[])
RETURNS TABLE(adjustment_id uuid, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT adjustment.id, hold.reason
  FROM public.session_billing_adjustments adjustment
  CROSS JOIN LATERAL (
    SELECT coalesce(
      CASE WHEN adjustment.status='failed' AND adjustment.last_error IN (
        'A required Stripe credit changed. Review Billing Adjustments before collecting the replacement charge.',
        'The required credit evidence is unavailable. Review Billing Adjustments.',
        'The original Stripe invoice is uncollectible. Review Billing Adjustments before collecting the replacement charge.',
        'The original Stripe payment is disputed. Review Billing Adjustments before collecting the replacement charge.',
        'A required billing adjustment has not yet completed. Review Billing Adjustments.'
      ) THEN adjustment.last_error END,
      public.session_billing_credit_prerequisite_hold(adjustment.id)
    ) reason
  ) hold
  WHERE (SELECT public.is_adminstaff_active())
    AND adjustment.id=ANY(p_adjustments)
    AND adjustment.status IN ('pending','retryable','processing','succeeded','failed')
    AND (adjustment.depends_on_adjustment_id IS NOT NULL OR adjustment.additional_dependency_id IS NOT NULL)
    AND hold.reason IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.get_admin_agent_billing_credit_holds(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_agent_billing_credit_holds(uuid[]) TO authenticated;

-- Call only after Stripe confirms deletion. Lock the booking before the
-- adjustment, as the native enqueue does, so a restored obligation is visible.
CREATE FUNCTION public.finish_reviewed_draft_deletion(
  p_adjustment uuid, p_attempt integer, p_stripe_invoice_id text
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_booking uuid;
  v_reason text;
BEGIN
  SELECT a.sessions_students_id INTO v_booking FROM public.session_billing_adjustments a
    WHERE a.id=p_adjustment;
  PERFORM 1 FROM public.sessions_students WHERE id=v_booking FOR UPDATE;
  SELECT a.reviewed_draft_hold_reason INTO v_reason FROM public.session_billing_adjustments a
    WHERE a.id=p_adjustment AND a.status='processing' AND a.attempt_count=p_attempt
      AND a.reviewed_draft_deletion_pending AND a.reviewed_stripe_invoice_id=p_stripe_invoice_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The reviewed draft deletion lost its processing claim.' USING ERRCODE='PT409';
  END IF;
  IF v_reason IS NULL AND public.session_student_is_chargeable(v_booking) THEN
    v_reason := 'The booking became payable again while its reviewed draft was deleted. Review Billing Adjustments.';
  END IF;
  UPDATE public.session_billing_adjustments
    SET status=CASE WHEN v_reason IS NULL THEN 'superseded'::public.session_billing_adjustment_status
        ELSE 'failed'::public.session_billing_adjustment_status END,
      completed_at=clock_timestamp(),
      last_error=coalesce(v_reason,'Superseded after re-evaluating the current session obligation'),
      reviewed_stripe_invoice_id=NULL, reviewed_draft_deletion_pending=false, reviewed_draft_hold_reason=NULL,
      reviewed_invoice_create_requested_at=NULL
    WHERE id=p_adjustment;
  RETURN CASE WHEN v_reason IS NULL THEN 'superseded' ELSE 'failed' END;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_reviewed_draft_deletion(uuid,integer,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_reviewed_draft_deletion(uuid,integer,text) TO service_role;

-- A reviewed credit waits for the native invoice finalization without spending attempts.
CREATE OR REPLACE FUNCTION private.claim_session_billing_adjustments_matching(
  p_limit integer,
  p_adjustment_ids uuid[]
)
RETURNS SETOF public.session_billing_adjustments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.session_billing_adjustments
  SET
    status = case when attempt_count>=max_attempts then 'failed'::public.session_billing_adjustment_status
      else 'retryable'::public.session_billing_adjustment_status end,
    next_attempt_at = now(),
    last_error = case when attempt_count>=max_attempts
      then 'The final billing attempt expired. Check the stored provider reference and reconcile this adjustment.'
      else 'Recovered after the previous processing lease expired' end,
    completed_at = case when attempt_count>=max_attempts then now() else null end,
    updated_at = now()
  WHERE status = 'processing'
    AND updated_at < now() - interval '30 minutes'
    AND (p_adjustment_ids IS NULL OR id = ANY(p_adjustment_ids));

  RETURN QUERY
  WITH ready AS (
    SELECT adjustment.id
    FROM public.session_billing_adjustments adjustment
    LEFT JOIN public.session_billing_adjustments dependency
      ON dependency.id = adjustment.depends_on_adjustment_id
    LEFT JOIN public.session_billing_adjustments additional_dependency
      ON additional_dependency.id = adjustment.additional_dependency_id
    WHERE adjustment.status IN ('pending', 'retryable')
      AND adjustment.next_attempt_at <= now()
      AND adjustment.attempt_count < adjustment.max_attempts
      AND (p_adjustment_ids IS NULL OR adjustment.id = ANY(p_adjustment_ids))
      AND NOT (adjustment.kind='credit_note' AND adjustment.admin_agent_billing_review is not null
        AND adjustment.stripe_credit_note_command is null AND EXISTS (
          SELECT 1 FROM public.invoice_items line
          JOIN public.invoices invoice ON invoice.id=line.invoice_id
          WHERE line.id=adjustment.source_invoice_item_id AND invoice.status='draft'
            AND line.deleted_at is null AND invoice.deleted_at is null
        ))
      -- A saved provider reference can require recovery regardless of the
      -- current prerequisite. Only the collection boundary can enable payment.
      AND (adjustment.reviewed_stripe_invoice_id IS NOT NULL OR adjustment.reviewed_issued_invoice IS NOT NULL
        OR adjustment.reviewed_invoice_create_requested_at IS NOT NULL
        OR adjustment.deferred_invoice_attempt ?| array['requestedAt', 'stripeInvoiceId']
        OR ((adjustment.depends_on_adjustment_id IS NULL OR dependency.status IN ('succeeded','superseded'))
          AND (adjustment.additional_dependency_id IS NULL OR additional_dependency.status IN ('succeeded','superseded'))
          AND ((adjustment.depends_on_adjustment_id IS NULL AND adjustment.additional_dependency_id IS NULL)
            OR public.session_billing_credit_prerequisite_hold(adjustment.id) IS NULL)))
    ORDER BY adjustment.created_at, adjustment.id
    FOR UPDATE OF adjustment SKIP LOCKED
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
  )
  UPDATE public.session_billing_adjustments adjustment
  SET
    status = 'processing',
    attempt_count = adjustment.attempt_count + 1,
    updated_at = now()
  FROM ready
  WHERE adjustment.id = ready.id
  RETURNING adjustment.*;
END;
$$;

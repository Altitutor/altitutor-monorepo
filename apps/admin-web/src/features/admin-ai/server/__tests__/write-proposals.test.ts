/** @jest-environment node */
import { getAgentWriteProposals } from '../write-proposals';
import { agentEntityInfo } from '../references';

jest.mock('server-only', () => ({}));
jest.mock('../references', () => ({ agentEntityInfo: jest.fn().mockResolvedValue(null) }));

it('shows both the old value and an explicit Database cell clear in approval', async () => {
  const id = 'a5320000-0000-4000-8000-000000000045';
  const data = [{
    id, message_id: 'assistant-message', thread_id: id, tool_name: 'change_admin_database', target_id: id,
    state: 'pending', expires_at: new Date(Date.now() + 60_000).toISOString(),
    domain_review: { title: 'Fictional Database', field: 'Score', newValue: null, previousValue: 17 },
    properties: { operation: { type: 'set-cell', fieldId: id, recordId: id, value: null, expectedRevision: 3 } },
    previous_values: {}, domain_result: null, skill_revision_ids: [],
  }];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) }) }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.changes).toContainEqual({
    key: 'newValue', label: 'Value',
    before: { text: '17', chips: [] }, after: { text: 'Cleared', chips: [] },
  });
});

it('shows each processed or unreconciled adjustment and its recovery link', async () => {
  const processed = 'a5320000-0000-4000-8000-000000000060';
  const failed = 'a5320000-0000-4000-8000-000000000061';
  const invoice = 'a5320000-0000-4000-8000-000000000062';
  const session = 'a5320000-0000-4000-8000-000000000063';
  const data = [{
    id: session, message_id: 'assistant-message', tool_name: 'log_admin_student_absence',
    state: 'applied', expires_at: new Date().toISOString(), domain_review: { title: 'Fictional Student' },
    properties: {}, previous_values: {}, domain_result: { billingAdjustmentIds: [processed, failed] }, skill_revision_ids: [],
  }];
  const billing = [
    { id: processed, status: 'succeeded', kind: 'credit_note', invoice_items: { invoice_id: invoice } },
    { id: failed, status: 'failed', kind: 'session_charge', sessions_students: { session_id: session } },
  ];
  const client = {
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: billing }) } : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, session);
  expect(proposal.billingAdjustments).toEqual([
    { id: processed, label: 'credit note', status: 'Processed', href: '/invoices/' + invoice, linkText: 'Open invoice' },
    { id: failed, label: 'session charge', status: 'Needs reconciliation', href: '/sessions/' + session, linkText: 'Open Session' },
  ]);
});

it('shows an issued credit while its notification needs reconciliation', async () => {
  const id = 'a5320000-0000-4000-8000-000000000060';
  const invoice = 'a5320000-0000-4000-8000-000000000062';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'log_admin_student_absence', state: 'applied',
    expires_at: new Date().toISOString(), properties: {}, previous_values: {},
    domain_result: { billingAdjustmentIds: [id] }, skill_revision_ids: [],
  }];
  const client = {
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: [{
          id, status: 'failed', kind: 'credit_note', admin_agent_billing_review: {},
          issued_credits: [{ invoice_id: invoice, status: 'issued', voided_at: null }],
        }] }) }
        : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.receipt).toBe('Saved. Credits issued. Review invoice notifications.');
  expect(proposal.billingAdjustments).toEqual([{
    id, label: 'credit note', status: 'Credit issued. Review invoice notification.',
    href: '/invoices/' + invoice, linkText: 'Open invoice', needsReview: true,
  }]);
});

const failedCreditId = 'a5320000-0000-4000-8000-000000000061';

it.each([
  ['credit reversal', { kind: 'credit_note', status: 'succeeded', voidedCredit: true },
    'Credit voided. Review billing.', '/invoices/', 'Open invoice'],
  ['failed original credit', { kind: 'session_charge', status: 'pending', depends_on_adjustment_id: failedCreditId },
    'Held. A required billing adjustment needs reconciliation.', '/billing/adjustments', 'Open Billing Adjustments'],
  ['failed former replacement credit', { kind: 'session_charge', status: 'retryable', additional_dependency_id: failedCreditId },
    'Held. A required billing adjustment needs reconciliation.', '/billing/adjustments', 'Open Billing Adjustments'],
] as const)('shows reconciliation for %s in the saved absence receipt', async (_scenario, row, status, href, linkText) => {
  const id = 'a5320000-0000-4000-8000-000000000060';
  const invoice = 'a5320000-0000-4000-8000-000000000062';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'log_admin_student_absence', state: 'applied',
    expires_at: new Date().toISOString(), properties: {}, previous_values: {},
    domain_result: { billingAdjustmentIds: [id] }, skill_revision_ids: [],
  }];
  const billing = [{
    id, ...row,
    ...('voidedCredit' in row && {
      issued_credits: [{ invoice_id: invoice, status: 'void', voided_at: new Date().toISOString() }],
    }),
  }];
  const client = {
    rpc: jest.fn().mockResolvedValue({ data: [{ adjustment_id: id, reason: status }] }),
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: billing }) }
        : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.receipt).toBe('Saved. Billing requires reconciliation.');
  expect(proposal.billingAdjustments).toEqual([{
    id, label: row.kind.replace('_', ' '), status,
    href: href === '/invoices/' ? href + invoice : href, linkText, needsReview: true,
  }]);
});

it('shows precise Session times and distinguishes repeated local clocks', async () => {
  const id = 'a5320000-0000-4000-8000-000000000063';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'change_admin_session',
    state: 'pending', expires_at: new Date(Date.now() + 60_000).toISOString(),
    domain_review: { title: 'Fictional Adelaide Session', previousSession: {
      start_at: '2027-04-04T02:30:01.123456+10:30', end_at: '2027-04-04T03:30:01+09:30',
    } },
    properties: { session: {
      start_at: '2027-04-04T02:30:01.123457+09:30', end_at: '2027-04-04T03:30:02+09:30',
    } },
    previous_values: {}, domain_result: null, skill_revision_ids: [],
  }];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) }) }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  const start = proposal.changes.find(({ key }) => key === 'start_at');
  const end = proposal.changes.find(({ key }) => key === 'end_at');
  expect(start?.before?.text).toMatch(/2:30:01\.123456.*GMT\+10:30/);
  expect(start?.after.text).toMatch(/2:30:01\.123457.*GMT\+9:30/);
  expect(end?.before?.text).toContain('3:30:01');
  expect(end?.after.text).toContain('3:30:02');
});

it('keeps the reviewed citation when the procedure is no longer published', async () => {
  const id = 'a5320000-0000-4000-8000-000000000063';
  const documentId = 'a5320000-0000-4000-8000-000000000030';
  const revisionId = 'a5320000-0000-4000-8000-000000000031';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'create_admin_staff',
    state: 'failed', expires_at: new Date().toISOString(), domain_review: { title: 'Fictional Staff' },
    properties: {}, previous_values: {}, domain_result: null, skill_revision_ids: [revisionId],
    skill_citations: [{ id: revisionId, title: 'Fictional staff guide', revision: 7, documentId }],
  }];
  const client = {
    from: (table: string) => ({
      select: () => table === 'workspace_skill_revisions'
        ? { in: async () => ({ data: [], error: null }) } : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.skills).toEqual([{
    id: revisionId, title: 'Fictional staff guide', revision: 7, href: '/files/items/' + documentId, currentlyPublished: false,
  }]);
});

it('links each same-name replacement to the Staff identity reviewed for that Session', async () => {
  const first = 'a5320000-0000-4000-8000-000000000601';
  const second = 'a5320000-0000-4000-8000-000000000602';
  const staff = [first, second].map((id) => ({ id, type: 'staff' as const, label: 'Fictional Same Name' }));
  for (const entity of staff) jest.mocked(agentEntityInfo).mockResolvedValueOnce({ entity, status: '', fields: [] });

  const affectedSessions = staff.map(({ id: replacementStaffId }, index) => ({
    replacementStaffId, replacement: 'Fictional Same Name',
    start_at: '2030-01-1' + index + 'T03:00:00Z',
    session: 'a5320000-0000-4000-8000-00000000061' + index,
  }));
  const data = [{
    id: first, message_id: 'staff-absence', tool_name: 'log_admin_staff_absence',
    state: 'pending', expires_at: new Date(Date.now() + 60_000).toISOString(),
    properties: {}, previous_values: {}, domain_review: { affectedSessions }, domain_result: null, skill_revision_ids: [],
  }];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) }) }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, first);
  const replacements = proposal.changes.filter(({ key }) => key.startsWith('replacement_staff_'));
  expect(replacements.map(({ after }) => after.chips)).toEqual([[staff[0]], [staff[1]]]);
  expect(replacements[0].label).not.toBe(replacements[1].label);
});

it('compares the previous and reviewed Class label and Subject', async () => {
  const id = 'a5320000-0000-4000-8000-000000000610';
  const before = { type: 'subject' as const, id: 'a5320000-0000-4000-8000-000000000611', label: 'Fictional Biology' };
  const after = { type: 'subject' as const, id: 'a5320000-0000-4000-8000-000000000612', label: 'Fictional Chemistry' };
  jest.mocked(agentEntityInfo).mockResolvedValueOnce({ entity: before, status: '', fields: [] });
  jest.mocked(agentEntityInfo).mockResolvedValueOnce({ entity: after, status: '', fields: [] });

  const data = [{
    id, message_id: 'class-change', tool_name: 'change_admin_class',
    state: 'pending', expires_at: new Date(Date.now() + 60_000).toISOString(),
    properties: { schedule: { cohort_label: 'Fictional New Class', subject_id: after.id } }, previous_values: {},
    domain_review: {
      previousSchedule: { cohort_label: 'Fictional Original Class', subject_id: before.id },
      cohort_label: 'Fictional New Class', subject_id: after.id,
    },
    domain_result: null, skill_revision_ids: [],
  }];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) }) }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.changes.find(({ key }) => key === 'cohort_label')).toMatchObject({
    before: { text: 'Fictional Original Class' }, after: { text: 'Fictional New Class' },
  });
  expect(proposal.changes.find(({ key }) => key === 'subject_id')).toMatchObject({
    before: { chips: [before] }, after: { chips: [after] },
  });
});

it('links all original and replacement Sessions after an absence batch with no adjustments', async () => {
  const first = 'a5320000-0000-4000-8000-000000000630';
  const second = 'a5320000-0000-4000-8000-000000000631';
  const replacement = 'a5320000-0000-4000-8000-000000000632';
  const data = [{
    id: first, message_id: 'student-absence', tool_name: 'log_admin_student_absence',
    state: 'applied', expires_at: new Date().toISOString(),
    properties: {}, previous_values: {}, skill_revision_ids: [],
    domain_review: { affectedSessions: [{
      session: first, start_at: '2030-01-10T03:00:00Z',
      replacementSession: replacement, replacement_start_at: '2030-01-11T03:00:00Z',
    }, {
      session: second, start_at: '2030-01-12T03:00:00Z',
      replacementSession: null, replacement_start_at: null,
    }] },
    domain_result: { billing: 'Saved. No invoice adjustment required.', billingAdjustmentIds: [] },
  }];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) }) }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, first);
  expect(proposal.relatedSessions).toEqual([
    { href: '/sessions/' + first, label: expect.stringContaining('Original Session') },
    { href: '/sessions/' + replacement, label: expect.stringContaining('Replacement Session') },
    { href: '/sessions/' + second, label: expect.stringContaining('Original Session') },
  ]);
  expect(proposal.receipt).toBe('Saved. No invoice adjustment required.');
  expect(proposal.billingAdjustments).toEqual([]);
});

it.each([
  { hasLine: true, uncollectible: false },
  { hasLine: false, uncollectible: false },
  { hasLine: true, uncollectible: true },
  { hasLine: false, uncollectible: false, collectionHoldReason: 'The reviewed payment method changed after approval.' },
])('keeps issued invoice reconciliation visible (%j)', async ({ hasLine, uncollectible, collectionHoldReason }) => {
  const id = 'a5320000-0000-4000-8000-000000000060';
  const invoice = 'a5320000-0000-4000-8000-000000000062';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'log_admin_student_absence', state: 'applied',
    expires_at: new Date().toISOString(), properties: {}, previous_values: {},
    domain_result: { billingAdjustmentIds: [id] }, skill_revision_ids: [],
  }];
  const client = {
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: [{
          id, status: 'retryable', kind: 'session_charge', admin_agent_billing_review: {},
          reviewed_issued_invoice: {
            stripeInvoiceId: 'in_fictional',
            matchesApproval: uncollectible,
            collectionUncollectible: uncollectible,
            ...(collectionHoldReason && { collectionHeld: true, collectionHoldReason }),
          },
          issued_lines: hasLine ? [{ invoice_id: invoice, line_kind: 'session_charge', deleted_at: null }] : [],
        }] }) }
        : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.receipt).toBe('Saved. Billing requires reconciliation.');
  expect(proposal.billingAdjustments).toEqual([{
    id, label: 'session charge', needsReview: true,
    ...(hasLine ? {
      status: uncollectible ? 'Invoice issued. Collection needs reconciliation.' : 'Charge issued. Needs reconciliation.',
      href: '/invoices/' + invoice, linkText: 'Open invoice',
    } : {
      status: 'Provider invoice in_fictional needs reconciliation.' + (collectionHoldReason ? ' ' + collectionHoldReason : ''),
      href: '/billing/adjustments', linkText: 'Open Billing Adjustments',
    }),
  }]);
});


it.each([
  { invoiceStatus: 'uncollectible', message: 'Invoice issued. Collection needs reconciliation.' },
  { invoiceStatus: 'void', message: 'Invoice voided. Review billing.' },
  { invoiceStatus: 'disputed', message: 'Invoice disputed. Review billing.' },
])('shows current collection after a processed adjustment becomes $invoiceStatus', async ({ invoiceStatus, message }) => {
  const id = 'a5320000-0000-4000-8000-000000000060';
  const invoice = 'a5320000-0000-4000-8000-000000000062';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'log_admin_student_absence', state: 'applied',
    expires_at: new Date().toISOString(), properties: {}, previous_values: {},
    domain_result: { billingAdjustmentIds: [id] }, skill_revision_ids: [],
  }];
  const client = {
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: [{
          id, status: 'succeeded', kind: 'session_charge', admin_agent_billing_review: {},
          reviewed_issued_invoice: { stripeInvoiceId: 'in_fictional', matchesApproval: true },
          issued_lines: [{ invoice_id: invoice, line_kind: 'session_charge', deleted_at: null, invoice: { status: invoiceStatus } }],
        }] }) }
        : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.receipt).toBe('Saved. Billing requires reconciliation.');
  expect(proposal.billingAdjustments).toEqual([{
    id, label: 'session charge', status: message, href: '/invoices/' + invoice, linkText: 'Open invoice', needsReview: true,
  }]);
});

it.each([
  'The original booking remains payable after its required credit was superseded.',
  'The original Stripe payment is disputed. Review Billing Adjustments before collecting the replacement charge.',
  'The original Stripe invoice is uncollectible. Review Billing Adjustments before collecting the replacement charge.',
])('shows the exact replacement billing hold from the dispatch rules (%s)', async (reason) => {
  const id = 'a5320000-0000-4000-8000-000000000060';
  const credit = 'a5320000-0000-4000-8000-000000000061';
  const rows = [{
    id, message_id: 'assistant-message', tool_name: 'log_admin_student_absence', state: 'applied',
    expires_at: new Date().toISOString(), properties: {}, previous_values: {},
    domain_result: { billingAdjustmentIds: [id] }, skill_revision_ids: [],
  }];
  const rpc = jest.fn().mockResolvedValue({ data: [{ adjustment_id: id, reason }] });
  const charge: Record<string, unknown> = {
    id, status: 'pending', kind: 'session_charge', admin_agent_billing_review: {},
    depends_on_adjustment_id: credit,
  };
  const client = {
    rpc,
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: [charge] }) }
        : { eq: () => ({ order: () => ({ limit: async () => ({ data: rows }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(rpc).toHaveBeenCalledWith('get_admin_agent_billing_credit_holds', { p_adjustments: [id] });
  expect(proposal.receipt).toBe('Saved. Billing requires reconciliation.');
  expect(proposal.billingAdjustments).toEqual([{
    id, label: 'session charge', status: reason, href: '/billing/adjustments',
    linkText: 'Open Billing Adjustments', needsReview: true,
  }]);
  rpc.mockResolvedValue({ data: [] });
  const [eligible] = await getAgentWriteProposals(client, id);
  expect(eligible.billingAdjustments?.[0].status).toBe('Queued');
  charge.status = 'failed';
  charge.admin_agent_billing_review = null;
  charge.deferred_invoice_attempt = { generation: 1 };
  const providerHold = 'A required Stripe credit changed. Review Billing Adjustments before collecting the replacement charge.';
  rpc.mockResolvedValue({ data: [{ adjustment_id: id, reason: providerHold }] });
  const [failedDeferred] = await getAgentWriteProposals(client, id);
  expect(failedDeferred.billingAdjustments?.[0]).toMatchObject({
    status: providerHold, href: '/billing/adjustments', linkText: 'Open Billing Adjustments', needsReview: true,
  });
  rpc.mockResolvedValue({ data: [] });
  const [failedWithoutProviderEvidence] = await getAgentWriteProposals(client, id);
  expect(failedWithoutProviderEvidence.billingAdjustments?.[0]).toMatchObject({
    status: 'Needs reconciliation', href: '/billing/adjustments', needsReview: true,
  });
  charge.status = 'succeeded';
  charge.issued_lines = [{
    invoice_id: credit, line_kind: 'session_charge', deleted_at: null, invoice: { status: 'paid' },
  }];
  const [processed] = await getAgentWriteProposals(client, id);
  expect(processed.billingAdjustments?.[0].status).toBe('Processed. Invoice paid.');
  rpc.mockResolvedValue({ data: [{ adjustment_id: id, reason }] });
  const [issuedWithHold] = await getAgentWriteProposals(client, id);
  expect(issuedWithHold.billingAdjustments?.[0]).toMatchObject({
    status: reason.startsWith('The original Stripe ') ? 'Invoice issued. ' + reason
      : 'Invoice issued. A required credit needs reconciliation.',
    href: '/invoices/' + credit,
  });
});

it.each([
  'The final billing attempt expired. Check the stored provider reference and reconcile this adjustment.',
  'The Stripe draft contains unrelated invoice lines. Review Billing Adjustments.',
])('shows the saved provider reference and reason when billing needs manual reconciliation', async (reason) => {
  const id = 'a5320000-0000-4000-8000-000000000060';
  const data = [{
    id, message_id: 'assistant-message', tool_name: 'log_admin_student_absence', state: 'applied',
    expires_at: new Date().toISOString(), properties: {}, previous_values: {},
    domain_result: { billingAdjustmentIds: [id] }, skill_revision_ids: [],
  }];
  const client = {
    from: (table: string) => ({
      select: () => table === 'session_billing_adjustments'
        ? { in: async () => ({ data: [{
          id, status: 'failed', kind: 'session_charge', last_error: reason,
          deferred_invoice_attempt: { stripeInvoiceId: 'in_fictional' },
        }] }) }
        : { eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) },
    }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.receipt).toBe('Saved. Billing requires reconciliation.');
  expect(proposal.billingAdjustments).toEqual([{
    id, label: 'session charge', status: 'Provider invoice in_fictional. ' + reason,
    href: '/billing/adjustments', linkText: 'Open Billing Adjustments', needsReview: true,
  }]);
});

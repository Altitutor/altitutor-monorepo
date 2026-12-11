import 'server-only';

import { randomUUID } from 'node:crypto';

import { BUSINESS_TIMEZONE, calculateFutureSessionAmount, type Database, type Json } from '@altitutor/shared';
import { normalizeContent } from '@/features/admin-mcp/server/operations';
import { columnLabel } from '@/features/spreadsheets/selection';
import { agentOperationalWrites } from './operational-tools';
import { agentEntityInfo } from './references';
import { agentWriteName, describeWriteTool } from '../write-tools';
import { composerDocument, entityIdentity, readComposer, type AgentEntity } from '../chat-content';
import { boundedChatMessages, type ChatMessage, type getChatThread } from './threads';
import type { AgentReasoningEffort } from '../reasoning';
import type { getAdminAiClient } from './settings';
import { z } from 'zod';

type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;
type ProposeWriteArgs = Database['public']['Functions']['propose_admin_agent_write']['Args'];
type NullableProposalArgs = 'p_target' | 'p_revision' | 'p_expected_updated_at' | 'p_reasoning';

export async function getEnabledAgentWrites(client: AdminClient) {
  const { data, error } = await client.from('admin_agent_write_tools').select('tool_name').eq('enabled', true);
  if (error) throw error;
  return new Set(data.map(({ tool_name }) => tool_name));
}

export async function getAgentWriteContext(client: AdminClient, threadId: string) {
  const { data, error } = await client.from('admin_agent_write_proposals')
    .select('tool_name, state, expires_at, result_id')
    .eq('thread_id', threadId).order('created_at', { ascending: false }).limit(6);
  if (error) throw error;
  const now = Date.now();
  return data.map(({ tool_name: tool, state, expires_at, result_id: resultId }) => ({
    tool, state: state === 'pending' && Date.parse(expires_at) <= now ? 'expired' : state, resultId,
  }));
}

export async function proposeAgentWrite(client: AdminClient, scope: {
  threadId: string;
  assistantId: string;
  userMessage: ChatMessage;
  thread: Awaited<ReturnType<typeof getChatThread>>;
  modelProfileId: string;
  effort: AgentReasoningEffort | null;
  skillRevisionIds?: ReadonlySet<string>;
}, tool: string, input: unknown) {
  const name = agentWriteName.parse(tool);
  const properties = z.record(z.string(), z.json());
  const { create } = describeWriteTool(name);
  const operationalTool = name in agentOperationalWrites ? agentOperationalWrites[name as keyof typeof agentOperationalWrites] : null;
  const operationalInput = operationalTool?.schema.parse(input);
  const parsed = operationalInput
    ? {
        id: 'id' in operationalInput ? operationalInput.id : null,
        revision: 'id' in operationalInput ? 0 : null,
        properties: Object.fromEntries(Object.entries(operationalInput).filter(([key]) => key !== 'id')),
      }
    : create
    ? { ...z.object({ properties }).parse(input), id: null, revision: null }
    : z.object({ id: z.guid(), revision: z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger), changes: properties })
      .transform(({ changes, ...rest }) => ({ ...rest, properties: changes })).parse(input);
  const normalized = operationalTool ? properties.parse(parsed.properties) : normalizeContent(parsed.properties);
  if ((name === 'create_admin_class' || name === 'change_admin_class') && operationalInput && 'schedule' in operationalInput) {
    normalized.schedule = {
      ...operationalInput.schedule,
      class_id: parsed.id ?? scope.assistantId,
      ...(operationalInput.schedule.schedule_type === 'RECURRING'
        ? { recurring_rows: operationalInput.schedule.recurring_rows.map((row, position) => ({ ...row, id: randomUUID(), position })) }
        : { custom_sessions: operationalInput.schedule.custom_sessions.map((row) => ({ ...row, id: randomUUID() })) }),
    };
  }
  const skills = [...scope.skillRevisionIds ?? []];
  const proposalReply: ChatMessage = {
    id: scope.assistantId,
    role: 'assistant',
    metadata: { skillRevisionIds: skills, skillContextVersion: 1 },
    parts: [{ type: 'text', text: 'I’ve prepared a change for your approval.' }],
  };
  const args: Omit<ProposeWriteArgs, NullableProposalArgs> & {
    [Key in NullableProposalArgs]: ProposeWriteArgs[Key] | null;
  } = {
    p_thread: scope.threadId,
    p_message: scope.assistantId,
    p_tool: name,
    p_target: parsed.id,
    p_revision: parsed.revision,
    p_properties: { ...normalized, ...(skills.length ? { _skillRevisionIds: skills } : {}) },
    p_messages: boundedChatMessages(scope.thread?.messages ?? [], [scope.userMessage, proposalReply]),
    p_first_message: scope.userMessage.parts[0].text.trim(),
    p_expected_updated_at: scope.thread?.updated_at ?? null,
    p_model: scope.modelProfileId,
    p_reasoning: scope.effort,
  };
  // Generated RPC types omit nullability. The SQL function uses null for missing targets,
  // revisions, existing threads, and reasoning settings.
  const { data, error } = await client.rpc('propose_admin_agent_write', args as ProposeWriteArgs);
  if (error?.code === 'PT422') throw new Error(error.message);
  if (error) throw new Error('Could not prepare this change. Check the record and try again.');
  return data;
}

const labels: Record<string, string> = {
  assigned_to: 'Assignee', issue_id: 'Issue', project_id: 'Project',
  project_lead_id: 'Project lead', member_ids: 'Project members', due_date: 'Due date',
  target_id: 'Linked record', is_tutor_documentation: 'Visible to tutors', newValue: 'Value',
};
const referenceKinds: Record<string, string> = {
  assigned_to: 'staff', project_lead_id: 'staff', member_ids: 'staff',
  issue_id: 'issue', project_id: 'project', folder_id: 'folder', parent_id: 'folder', replacement_staff_id: 'staff', subject_id: 'subject',
};

const calendarDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeZone: 'UTC' });
const dateAndTime = new Intl.DateTimeFormat('en-AU', {
  year: 'numeric', month: 'long', day: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'shortOffset', timeZone: BUSINESS_TIMEZONE,
});

function formatWriteDate(key: string, raw: string) {
  if (!key.endsWith('_date') && !key.endsWith('_at')) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return calendarDate.format(date);
  const fraction = /T\d{2}:\d{2}:\d{2}(\.\d+)(?:Z|[+-])/.exec(raw)?.[1]?.replace(/0+$/, '');
  if (!fraction || fraction === '.') return dateAndTime.format(date);
  return dateAndTime.formatToParts(date).map(({ type, value }) => type === 'second' ? value + fraction : value).join('');
}

const adjustments = z.array(z.guid());
const billingReceipt = z.object({
  billingAdjustmentIds: adjustments.optional(),
  supersededBillingAdjustmentIds: adjustments.optional(),
});

function receiptAdjustmentIds(result: Json | undefined) {
  const receipt = billingReceipt.safeParse(result).data;
  return [...new Set([...(receipt?.billingAdjustmentIds ?? []), ...(receipt?.supersededBillingAdjustmentIds ?? [])])];
}

function reviewFieldLabel(key: string) {
  return labels[key] ?? key.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
}

const hourlyRate = z.object({ billing_type: z.string(), hourly_rate_cents: z.number(), currency: z.string() });
const activePeriod = { effective_from: z.string(), effective_until: z.string().nullable() };
const futurePriceBasis = z.object({
  session: z.object({ id: z.guid(), subjectId: z.guid(), billingType: z.string(), startAt: z.string(), endAt: z.string() }),
  studentId: z.guid(),
  pricing: z.array(hourlyRate),
  pricingOverrides: z.array(hourlyRate.extend({ subject_id: z.guid(), ...activePeriod })),
  subsidies: z.array(z.object({ id: z.guid(), student_id: z.guid(), subject_id: z.guid(), billing_type: z.string(),
    price_cents: z.number(), currency: z.string().nullable(), ...activePeriod, effective_from: z.string().nullable() })),
});

function describeReviewedValue(value: Json, key: string): string {
  if (value === null) return 'Cleared';
  if (key.endsWith('PriceBasis')) {
    const basis = futurePriceBasis.safeParse(value).data;
    if (!basis) return 'Estimate unavailable';
    const { amountCents, currency } = calculateFutureSessionAmount(basis.session, basis);
    return 'Estimated ' + new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'code' })
      .format(amountCents / 100) + ' before account balances and invoice adjustments';
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return formatWriteDate(key, value);
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.length ? value.map((entry) => describeReviewedValue(entry, key)).join('\n\n') : 'None';
  }
  const currency = typeof value.currency === 'string' && /^[A-Z]{3}$/i.test(value.currency) ? value.currency : null;
  const moneyFields = { invoiceLineCents: 'Invoice line amount', expectedAdjustmentCents: 'Expected adjustment' };
  const money = currency ? new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'code' }) : null;
  return Object.entries(value).flatMap(([field, entry]) => {
    if (entry === undefined || entry === null || field === 'billingBinding' || field === 'replacementStaffId' || (money && field === 'currency')) return [];
    if (money && typeof entry === 'number' && Object.hasOwn(moneyFields, field)) {
      return [moneyFields[field as keyof typeof moneyFields] + '  ' + money.format(entry / 100)];
    }
    return [reviewFieldLabel(field.replace(/PriceBasis$/, ' charge')) + '  ' + describeReviewedValue(entry, field)];
  }).join('\n');
}

export type WriteValue = { text: string; chips: AgentEntity[]; document?: Json };
export interface WriteProposal {
  id: string;
  messageId: string;
  verb: ReturnType<typeof describeWriteTool>['verb'];
  noun: string;
  title: string | null;
  target: AgentEntity | null;
  state: string;
  failure: string | null;
  href?: string;
  receipt?: string;
  relatedSessions?: { href: string; label: string }[];
  billingAdjustments?: { id: string; label: string; status: string; href?: string; linkText?: string; needsReview?: true }[];
  skills?: { id: string; href: string; title: string; revision: number; currentlyPublished?: boolean }[];
  changes: { key: string; label: string; before: WriteValue | null; after: WriteValue }[];
}

const staffReplacement = z.object({
  session: z.guid(),
  start_at: z.string(),
  replacementStaffId: z.guid(),
});

const studentAbsenceSessions = z.array(z.object({
  session: z.guid(),
  start_at: z.string(),
  replacementSession: z.guid().nullable(),
  replacement_start_at: z.string().nullable(),
}));

const reviewedIssuedInvoice = z.object({
  stripeInvoiceId: z.string(), matchesApproval: z.boolean(), collectionUncollectible: z.boolean().optional(),
  collectionHeld: z.boolean().optional(),
  collectionHoldReason: z.string().optional(),
});

const skillCitation = z.object({ id: z.guid(), title: z.string(), revision: z.int(), documentId: z.guid() });

export async function getAgentWriteProposals(client: AdminClient, threadId: string): Promise<WriteProposal[]> {
  const { data, error } = await client.from('admin_agent_write_proposals')
    .select('id, message_id, tool_name, target_id, properties, previous_values, state, expires_at, failure, result_id, domain_review, domain_result, skill_revision_ids, skill_citations')
    .eq('thread_id', threadId).order('created_at', { ascending: false }).limit(40);
  if (error) throw error;
  const domainObject = z.record(z.string(), z.json());
  const adjustmentIds = [...new Set(data.flatMap(({ domain_result }) =>
    receiptAdjustmentIds(domain_result)))];
  const skillIds = [...new Set(data.flatMap(({ skill_revision_ids }) => skill_revision_ids))];
  const [billing, skillResult] = await Promise.all([
    adjustmentIds.length > 0 ? client.from('session_billing_adjustments')
      .select('id,status,kind,last_error,depends_on_adjustment_id,additional_dependency_id, admin_agent_billing_review, reviewed_issued_invoice, reviewed_stripe_invoice_id, deferred_invoice_attempt, sessions_students!session_billing_adjustments_sessions_students_id_fkey(session_id,student_id), issued_credits:credit_notes!credit_notes_billing_adjustment_id_fkey(invoice_id,status,voided_at), invoice_items!session_billing_adjustments_source_invoice_item_id_fkey(invoice_id), issued_lines:invoice_items!invoice_items_billing_adjustment_id_fkey(invoice_id,line_kind,deleted_at,invoice:invoices!invoice_items_invoice_id_fkey(status))')
      .in('id', adjustmentIds) : null,
    skillIds.length > 0 ? client.from('workspace_skill_revisions').select('id,title,document_revision,document_id').in('id', skillIds) : null,
  ]);
  const skills = new Map((skillResult?.data ?? []).map(({ id, title, document_revision, document_id }) => [id, {
    id, title, revision: document_revision, href: '/files/items/' + document_id,
  }]));
  const billingRows = new Map((billing?.data ?? []).map((adjustment) => [adjustment.id, adjustment]));
  const chargesWithDependencies = (billing?.data ?? [])
    .filter((row) => row.depends_on_adjustment_id || row.additional_dependency_id)
    .map((row) => row.id);
  const creditHolds = chargesWithDependencies.length ? await client.rpc('get_admin_agent_billing_credit_holds', {
    p_adjustments: chargesWithDependencies,
  }) : null;
  const creditHoldByAdjustment = new Map((creditHolds?.data ?? []).map((hold) => [hold.adjustment_id, hold.reason]));
  const resolved = new Map<string, Promise<AgentEntity | null>>();
  const resolve = (type: string, id: unknown) => {
    const parsed = entityIdentity.safeParse({ type, id });
    if (!parsed.success) return Promise.resolve(null);
    const key = `${parsed.data.type}:${parsed.data.id}`;
    const cached = resolved.get(key);
    if (cached) return cached;
    const lookup = agentEntityInfo(client, parsed.data).then((result) => result?.entity ?? null);
    resolved.set(key, lookup);
    return lookup;
  };
  return Promise.all(data.map(async (row): Promise<WriteProposal> => {
    const { kind, create, entityType, noun, verb } = describeWriteTool(agentWriteName.parse(row.tool_name));
    const properties = z.record(z.string(), z.json()).parse(row.properties);
    const previous = z.record(z.string(), z.json()).parse(row.previous_values);
    const value = async (key: string, raw: Json): Promise<WriteValue> => {
      const doc = composerDocument.safeParse(raw);
      if (doc.success) {
        const { mentions } = readComposer(doc.data);
        const chips = await Promise.all(mentions.map(({ type, id }) => resolve(type, id)));
        return { text: '', document: doc.data, chips: chips.filter((chip) => chip !== null) };
      }
      const targetKind = properties.target_type === 'document' ? 'note' : properties.target_type;
      const type = key === 'target_id' && kind === 'note' ? String(targetKind) : referenceKinds[key];
      if (type && raw !== null) {
        const ids = Array.isArray(raw) ? raw : [raw];
        const entries = await Promise.all(ids.slice(0, 12).map((id) => resolve(type, id)));
        const unresolved = ids.filter((_, index) => !entries[index]);
        return { text: unresolved.join(', '), chips: entries.filter((entry) => entry !== null) };
      }
      return { text: describeReviewedValue(raw, key), chips: [] };
    };
    const review = domainObject.safeParse(row.domain_review).data;
    const result = domainObject.safeParse(row.domain_result).data;
    const reviewedSkills = new Map((z.array(skillCitation).safeParse(row.skill_citations).data ?? [])
      .map((citation) => [citation.id, citation]));
    const profile = domainObject.safeParse(review?.profile).data;
    const previousProfile = domainObject.safeParse(review?.previousProfile).data;
    const session = domainObject.safeParse(properties.session).data;
    const previousSession = domainObject.safeParse(review?.previousSession).data;
    const previousSchedule = domainObject.safeParse(review?.previousSchedule).data;
    const cellReview = z.array(z.object({
      row: z.int(), column: z.int(), before: z.string().nullable(), after: z.string().nullable(),
    })).safeParse(review?.cells).data;
    const display = review ? {
      ...Object.fromEntries(Object.entries(properties).filter(([key]) =>
        !['changes', 'operations', 'profile', 'session', 'folderId'].includes(key))),
      ...profile,
      ...session,
      ...Object.fromEntries(Object.entries(review).filter(([key, entry]) =>
        !['href', 'title', 'cells', 'folderId', 'previousValue', 'profile', 'previousProfile', 'previousSession',
          'previousSchedule', 'schemaRevision', 'gridRevision', 'recordVersion', 'sessionVersion', 'newValue'].includes(key) && entry !== null)),
      ...(row.tool_name === 'create_admin_class' || row.tool_name === 'change_admin_class'
        ? { cohort_label: review.cohort_label ?? null, subject_id: review.subject_id ?? null } : {}),
      ...(row.tool_name === 'change_admin_database' && domainObject.safeParse(properties.operation).data?.type === 'set-cell'
        ? { newValue: review.newValue ?? null } : {}),
      ...Object.fromEntries(cellReview?.map(({ row, column, after }) => [columnLabel(column) + row, after]) ?? []),
    } : properties;
    const before = review ? {
      ...previous,
      ...previousProfile,
      ...previousSession,
      ...previousSchedule,
      ...(review.newValue !== undefined ? { newValue: review.previousValue ?? null } : {}),
      ...Object.fromEntries(cellReview?.map(({ row, column, before }) => [columnLabel(column) + row, before]) ?? []),
    } : previous;
    const changes = await Promise.all(Object.entries(display).map(async ([key, raw]) => ({
      key, label: reviewFieldLabel(key),
      before: !create && key in before ? await value(key, before[key]) : null,
      after: await value(key, raw),
    })));
    if (row.tool_name === 'log_admin_staff_absence' && Array.isArray(review?.affectedSessions)) {
      const replacements = review.affectedSessions.flatMap((entry) => {
        const parsed = staffReplacement.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      });
      changes.push(...await Promise.all(replacements.map(async ({ session, start_at, replacementStaffId }) => ({
        key: 'replacement_staff_' + session,
        label: 'Replacement Staff for ' + formatWriteDate('start_at', start_at),
        before: null,
        after: await value('replacement_staff_id', replacementStaffId),
      }))));
    }
    const absenceSessions = row.tool_name === 'log_admin_student_absence'
      ? studentAbsenceSessions.safeParse(review?.affectedSessions).data
      : undefined;
    const relatedSessions = absenceSessions?.flatMap((entry) => [
      { href: '/sessions/' + entry.session, label: 'Original Session · ' + formatWriteDate('start_at', entry.start_at) },
      ...(entry.replacementSession && entry.replacement_start_at ? [{
        href: '/sessions/' + entry.replacementSession,
        label: 'Replacement Session · ' + formatWriteDate('start_at', entry.replacement_start_at),
      }] : []),
    ]);
    const title = review?.title ?? properties.title ?? properties.name;
    const href = result?.href ?? review?.href;
    const savedAdjustments = receiptAdjustmentIds(result);
    const billingStates: Array<string | undefined> = [];
    const creditNotificationPending = new Set<string>();
    const billingAdjustments = savedAdjustments.map((id) => {
      const adjustment = billingRows.get(id);
      const issuedCredit = adjustment?.issued_credits?.find((credit) =>
        credit.status === 'issued' && !credit.voided_at);
      const voidedCredit = issuedCredit ? undefined : adjustment?.issued_credits?.find((credit) =>
        credit.status === 'void' || credit.voided_at);
      if (issuedCredit && adjustment?.status !== 'succeeded') creditNotificationPending.add(id);
      const issuedCharge = adjustment?.issued_lines?.find((line) =>
        !line.deleted_at && (line.line_kind === 'session_charge' || line.line_kind === 'restoration_charge'));
      const invoiceId = issuedCredit?.invoice_id ?? voidedCredit?.invoice_id
        ?? adjustment?.invoice_items?.invoice_id ?? issuedCharge?.invoice_id;
      const providerInvoice = reviewedIssuedInvoice.safeParse(adjustment?.reviewed_issued_invoice).data;
      const deferredInvoice = z.object({ stripeInvoiceId: z.string() }).safeParse(adjustment?.deferred_invoice_attempt).data;
      const providerInvoiceId = providerInvoice?.stripeInvoiceId ?? adjustment?.reviewed_stripe_invoice_id ?? deferredInvoice?.stripeInvoiceId;
      const sessionId = adjustment?.sessions_students?.session_id;
      const studentId = adjustment?.sessions_students?.student_id;
      const state = adjustment?.status;
      const collectionStatus = issuedCharge?.invoice?.status;
      const uncollectible = collectionStatus === 'uncollectible' || (!collectionStatus && providerInvoice?.collectionUncollectible);
      const voided = collectionStatus === 'void';
      const disputed = collectionStatus === 'disputed';
      const creditHold = creditHoldByAdjustment.get(id);
      const issuedDespiteCredit = Boolean(creditHold && issuedCharge);
      const providerRecoveryReason = state === 'failed' && (
        adjustment?.last_error === 'The final billing attempt expired. Check the stored provider reference and reconcile this adjustment.' ||
        adjustment?.last_error === 'The Stripe draft contains unrelated invoice lines. Review Billing Adjustments.'
      ) ? adjustment.last_error : undefined;
      const preciseHold = creditHold?.startsWith('The original Stripe ') ? creditHold
        : state === 'failed' && adjustment?.last_error ===
          'The booking became payable again while its reviewed draft was deleted. Review Billing Adjustments.'
          ? adjustment.last_error : undefined;
      const needsReview = providerInvoice?.matchesApproval === false || providerInvoice?.collectionHeld === true ||
        uncollectible || voided || disputed || voidedCredit ||
        Boolean(creditHold || providerRecoveryReason) || (state === 'failed' && Boolean(adjustment?.admin_agent_billing_review ||
          adjustment?.deferred_invoice_attempt || adjustment?.depends_on_adjustment_id || adjustment?.additional_dependency_id));
      billingStates.push(needsReview ? 'failed' : state);
      const billingEmailUnavailable = needsReview && adjustment?.last_error?.endsWith('Review Student Billing.');
      const link = billingEmailUnavailable && studentId ? { href: '/students/' + studentId + '?tab=billing', linkText: 'Open Student Billing' }
        : creditHold && !issuedCharge ? { href: '/billing/adjustments', linkText: 'Open Billing Adjustments' }
          : invoiceId ? { href: '/invoices/' + invoiceId, linkText: 'Open invoice' }
            : needsReview ? { href: '/billing/adjustments', linkText: 'Open Billing Adjustments' }
              : { href: sessionId ? '/sessions/' + sessionId : undefined, linkText: sessionId ? 'Open Session' : undefined };
      const status = preciseHold ? (issuedCharge ? 'Invoice issued. ' + preciseHold : preciseHold)
        : providerRecoveryReason ? (providerInvoiceId ? 'Provider invoice ' + providerInvoiceId + '. ' : '') + providerRecoveryReason
        : creditHold && !issuedCharge ? (providerInvoiceId
        ? 'Provider invoice ' + providerInvoiceId + ' and its required credit need reconciliation.'
        : creditHold)
        : voidedCredit ? 'Credit voided. Review billing.'
          : issuedCredit && state !== 'succeeded' ? 'Credit issued. Review invoice notification.'
            : providerInvoiceId && !invoiceId && needsReview ? 'Provider invoice ' + providerInvoiceId + ' needs reconciliation.' +
              (providerInvoice?.collectionHoldReason ? ' ' + providerInvoice.collectionHoldReason : '')
              : disputed ? 'Invoice disputed. Review billing.'
                : providerInvoice?.matchesApproval === false ? 'Charge issued. Needs reconciliation.'
                  : voided ? 'Invoice voided. Review billing.'
                    : uncollectible ? 'Invoice issued. Collection needs reconciliation.'
                      : providerInvoice?.collectionHeld ? 'Invoice issued. ' +
                        (providerInvoice.collectionHoldReason ?? 'Automatic collection held for review.')
                        : issuedDespiteCredit ? 'Invoice issued. A required credit needs reconciliation.'
                        : state === 'succeeded' ? (adjustment?.last_error ? 'Processed. Review invoice notification.'
                          : collectionStatus === 'open' ? 'Invoice issued. Payment pending.'
                            : collectionStatus === 'paid' ? 'Processed. Invoice paid.' : 'Processed')
                          : billingEmailUnavailable ? 'Held. The existing customer invoice email needs review.'
                            : state === 'failed' ? (issuedCharge ? 'Charge issued. Needs reconciliation.' : 'Needs reconciliation')
                              : state === 'superseded' ? 'No longer required'
                                : state === 'processing' ? 'Processing'
                                  : state ? 'Queued' : 'Status unavailable';
      return {
        id,
        label: adjustment?.kind ? reviewFieldLabel(adjustment.kind) : 'Billing adjustment',
        status,
        ...link,
        ...(needsReview && { needsReview: true as const }),
      };
    });
    const status = creditNotificationPending.size > 0 && creditNotificationPending.size === savedAdjustments.length
      ? 'Saved. Credits issued. Review invoice notifications.'
      : !savedAdjustments.length ? result?.billing ?? result?.summary
      : billingStates.some((entry) => entry === 'failed') ? 'Saved. Billing requires reconciliation.'
        : billingStates.some((entry) => entry === undefined) ? 'Saved. Billing status is currently unavailable.'
          : billingStates.every((entry) => entry === 'superseded') ? 'Saved. No adjustment remains required.'
            : billingStates.every((entry) => entry === 'succeeded' || entry === 'superseded')
              ? 'Saved. Billing adjustments processed.' : 'Saved. Billing adjustments queued.';
    return {
      id: row.id,
      messageId: row.message_id,
      verb,
      noun,
      href: typeof href === 'string' && /^\/(?:files|classes|sessions|students|parents|staff)\/[a-z0-9/#?=&-]+$/i.test(href) ? href : undefined,
      receipt: typeof status === 'string' ? status : undefined,
      relatedSessions,
      billingAdjustments,
      skills: row.skill_revision_ids.flatMap((id) => {
        const current = skills.get(id);
        const reviewed = reviewedSkills.get(id);
        if (!reviewed) return current ? [current] : [];
        return [{
          id, title: reviewed.title, revision: reviewed.revision, href: '/files/items/' + reviewed.documentId,
          currentlyPublished: skillResult?.error ? undefined : Boolean(current),
        }];
      }),
      title: typeof title === 'string' ? title : null,
      target: entityType && !review ? await resolve(entityType, row.result_id ?? row.target_id) : null,
      state: row.state === 'pending' && new Date(row.expires_at).getTime() <= Date.now() ? 'expired' : row.state,
      failure: row.failure,
      changes,
    };
  }));
}

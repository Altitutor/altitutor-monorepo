import 'server-only';

import { BUSINESS_TIMEZONE, type Database, type Json } from '@altitutor/shared';
import { normalizeContent } from '@/features/admin-mcp/server/operations';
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
}, tool: string, input: unknown) {
  const name = agentWriteName.parse(tool);
  const properties = z.record(z.string(), z.json());
  const { create } = describeWriteTool(name);
  const parsed = create
    ? { ...z.object({ properties }).parse(input), id: null, revision: null }
    : z.object({ id: z.guid(), revision: z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger), changes: properties })
      .transform(({ changes, ...rest }) => ({ ...rest, properties: changes })).parse(input);
  const normalized = normalizeContent(parsed.properties);
  const proposalReply: ChatMessage = {
    id: scope.assistantId,
    role: 'assistant',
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
    p_properties: normalized,
    p_messages: boundedChatMessages(scope.thread?.messages ?? [], [scope.userMessage, proposalReply]),
    p_first_message: scope.userMessage.parts[0].text.trim(),
    p_expected_updated_at: scope.thread?.updated_at ?? null,
    p_model: scope.modelProfileId,
    p_reasoning: scope.effort,
  };
  // Generated RPC types omit nullability. The SQL function uses null for missing targets,
  // revisions, existing threads, and reasoning settings.
  const { data, error } = await client.rpc('propose_admin_agent_write', args as ProposeWriteArgs);
  if (error) throw new Error('Could not prepare this change. Check the record and try again.');
  return data;
}

const labels: Record<string, string> = {
  assigned_to: 'Assignee', issue_id: 'Issue', project_id: 'Project',
  project_lead_id: 'Project lead', member_ids: 'Project members', due_date: 'Due date',
  target_id: 'Linked record', is_tutor_documentation: 'Visible to tutors',
};
const referenceKinds: Record<string, string> = {
  assigned_to: 'staff', project_lead_id: 'staff', member_ids: 'staff',
  issue_id: 'issue', project_id: 'project', folder_id: 'folder', parent_id: 'folder',
};

const calendarDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeZone: 'UTC' });
const dateAndTime = new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeStyle: 'short', timeZone: BUSINESS_TIMEZONE });

function formatWriteDate(key: string, raw: string) {
  if (!key.endsWith('_date') && !key.endsWith('_at')) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? calendarDate : dateAndTime).format(date);
}

export type WriteValue = { text: string; chips: AgentEntity[]; document?: Json };
export interface WriteProposal {
  id: string;
  messageId: string;
  verb: 'Create' | 'Update';
  noun: string;
  title: string | null;
  target: AgentEntity | null;
  state: string;
  failure: string | null;
  changes: { key: string; label: string; before: WriteValue | null; after: WriteValue }[];
}

export async function getAgentWriteProposals(client: AdminClient, threadId: string): Promise<WriteProposal[]> {
  const { data, error } = await client.from('admin_agent_write_proposals')
    .select('id, message_id, tool_name, target_id, properties, previous_values, state, expires_at, failure, result_id')
    .eq('thread_id', threadId).order('created_at', { ascending: false }).limit(40);
  if (error) throw error;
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
    const { kind, create, entityType, noun } = describeWriteTool(agentWriteName.parse(row.tool_name));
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
      return { text: raw === null ? 'Cleared' : typeof raw === 'object' ? JSON.stringify(raw, null, 2) : typeof raw === 'string' ? formatWriteDate(key, raw) : String(raw), chips: [] };
    };
    const changes = await Promise.all(Object.entries(properties).map(async ([key, raw]) => ({
      key, label: labels[key] ?? key.replaceAll('_', ' '),
      before: !create && key in previous ? await value(key, previous[key]) : null,
      after: await value(key, raw),
    })));
    const title = properties.title ?? properties.name;
    return {
      id: row.id,
      messageId: row.message_id,
      verb: create ? 'Create' : 'Update',
      noun,
      title: typeof title === 'string' ? title : null,
      target: await resolve(entityType, row.result_id ?? row.target_id),
      state: row.state === 'pending' && new Date(row.expires_at).getTime() <= Date.now() ? 'expired' : row.state,
      failure: row.failure,
      changes,
    };
  }));
}

import 'server-only';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { extractTextFromNoteContent } from '@/shared/utils/noteContentUtils';
import { defineAdminTools } from '@/features/admin-mcp/server/register-tools';
import { adminChatFilesReads } from './files-tools';
import { draftMessageInput, prepareMessageDraft } from './message-draft';
import { adminChatSkillTools } from './skills';
import { agentOperationalWrites } from './operational-tools';
import { agentEntityInfo } from './references';
import { agentNavigationInput, manualReviewLinks, staffCreationPane, staffInviteCreationPane, studentBillingHandoff } from '../navigation';
import { staffCreationHandoff } from './profile-roster-tools';
import { resolveAgentNavigation } from './navigation';
import { agentReference, toolReferenceCandidates } from './tool-references';
import { entityIdentity, type AgentEntity } from '../chat-content';
import type { getAdminAiClient } from './settings';

export function adminChatTools(client: NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>, writes?: {
  enabled: ReadonlySet<string>;
  requireProcedure?: () => void;
  propose: (name: string, input: unknown) => Promise<string>;
}, invokedSkills = new Set<string>(), documentReadOnly = false, documentEditTarget?: string) {
  const skills = adminChatSkillTools(client, invokedSkills);
  const tools: ToolSet = { ...skills.tools, ...adminChatFilesReads(client) };
  function requireProcedure() {
    skills.requireCompleteRead();
    writes?.requireProcedure?.();
  }
  const referenceLookups = new Map<string, Promise<AgentEntity | null>>();
  function getToolReference(candidate: Pick<AgentEntity, 'type' | 'id'>) {
    const key = `${candidate.type}:${candidate.id}`;
    const cached = referenceLookups.get(key);
    if (cached) return cached;
    if (referenceLookups.size >= 24) return Promise.resolve(null);
    const found = agentEntityInfo(client, candidate).then((details) => details?.entity ?? null);
    referenceLookups.set(key, found);
    return found;
  }
  defineAdminTools((name, definition, execute) => {
    if (name in tools || (documentReadOnly && !definition.annotations.readOnlyHint)) return;
    if (!definition.annotations.readOnlyHint) {
      if (!writes?.enabled.has(name) || (documentEditTarget && name !== 'change_admin_document')) return;
      const inputSchema = definition.inputSchema.omit({ idempotencyKey: true });
      tools[name] = tool({
        description: `Propose a change for approval. This action does not apply before approval. ${definition.description.replace('Reuse idempotencyKey on retries. ', '')}`,
        inputSchema,
        async execute(input) {
          const properties = inputSchema.parse(input);
          if (documentEditTarget && properties.id !== documentEditTarget) {
            return { error: 'Review or edit the Document cited in this request.' };
          }
          requireProcedure();
          return { proposalId: await writes.propose(name, properties) };
        },
      });
      return;
    }
    tools[name] = tool({
      description: name === 'read_admin_file'
        ? 'Retrieve authorized file metadata. Open the file in Altitutor to view its content.'
        : definition.description,
      inputSchema: definition.inputSchema,
      async execute(input, { abortSignal }) {
        const { data, error } = await client.rpc('is_adminstaff_active');
        if (error || data !== true) throw new Error('Administrator access required.');
        const parsed: Record<string, unknown> = definition.inputSchema.parse(input);
        const dataset = z.string().safeParse(parsed.dataset).data?.trim().replace(/^admin_reporting\./i, '').toLowerCase();
        const liveDocument = name === 'get_admin_entity' && dataset === 'notes_documents';
        const allowLiveContent = documentReadOnly || (liveDocument && parsed.id === documentEditTarget && Boolean(documentEditTarget));
        if (liveDocument && !allowLiveContent) parsed.full = false;
        const result = await execute(definition.inputSchema.parse(parsed), {
          userClient: () => client, signal: abortSignal, includeFileDownloadUrl: false, publishedProceduresOnly: !allowLiveContent,
        });
        if (result.isError) {
          const failure = result.content.some((part) =>
            part.type === 'text' && part.text === 'Reporting connection is not configured.',
          );
          throw new Error(failure ? 'Reporting is not configured for this environment.' : 'The Altitutor tool could not complete this request.');
        }
        const output = result.structuredContent ?? result.content;
        if (JSON.stringify(output).length > 24000) {
          if (liveDocument && documentReadOnly) {
            const document = z.object({ result: z.object({
              record: z.object({ id: z.guid(), title: z.string(), content: z.json() }),
            }) }).safeParse(output).data?.result.record;
            if (document) return { result: { record: {
              ...document, content: extractTextFromNoteContent(document.content).slice(0, 6000),
            }, truncated: true } };
          }
          return { error: 'The result is too large for chat. Narrow the query or request an aggregate.' };
        }
        const references = (await Promise.all(toolReferenceCandidates(name, input, output).map(getToolReference)))
          .filter((entity) => entity !== null).map(agentReference);
        return references.length && !Array.isArray(output) ? { ...output, references } : output;
      },
    });
  });
  let opened = false;
  if (writes && !documentReadOnly && !documentEditTarget) {
    for (const [name, { description, schema }] of Object.entries(agentOperationalWrites)) {
      if (!writes.enabled.has(name)) continue;
      const inputSchema: z.ZodType<unknown> = schema;
      tools[name] = tool({
        description: `Prepare for operator approval. ${description}`,
        inputSchema,
        async execute(input) {
          try {
            const properties = schema.parse(input);
            requireProcedure();
            if (name === 'create_admin_staff') {
              const handoff = staffCreationHandoff.safeParse(properties).data;
              if (handoff) {
                const invite = handoff.reviewInStaff === 'login';
                const pane = invite ? staffInviteCreationPane : staffCreationPane;
                const failure = {
                  error: invite
                    ? 'Create the Staff profile in AdminWeb to open the Send Invite form.'
                    : 'Review the requested role or status in Staff creation.',
                  manualReviewLinks: [pane.href],
                };
                if (opened) return failure;
                opened = true;
                return { ...failure, pane };
              }
            }
            return { proposalId: await writes.propose(name, properties) };
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Could not prepare the change.';
            const links = [...new Set(message.match(manualReviewLinks) ?? [])];
            const failure = { error: message, ...(links.length ? { manualReviewLinks: links } : {}) };
            const [href, id] = links.map((link) => studentBillingHandoff.exec(link)).find(Boolean) ?? [];
            if (opened || !href || !id) return failure;
            opened = true;
            const record = await getToolReference({ type: 'student', id });
            if (record) return { ...failure, pane: { href, title: 'Student Billing' } };
            opened = false;
            return failure;
          }
        },
      });
    }
  }
  if (!documentReadOnly && !documentEditTarget) tools.draft_admin_message = tool({
    description: 'Prefill an editable Messages composer in a verified conversation. Resolve ambiguous senders and destinations before drafting. The operator controls Send and scheduling. This tool only creates a local draft in the Messages pane.',
    inputSchema: draftMessageInput,
    async execute(input) {
      if (opened) return { error: 'A pane has already been requested this turn.' };
      try {
        requireProcedure();
      } catch (error) {
        return { error: error instanceof Error ? error.message : 'Review the requested procedure before drafting.' };
      }
      opened = true;
      try {
        const result = await prepareMessageDraft(client, input);
        if ('error' in result) opened = false;
        return result;
      } catch {
        opened = false;
        return { error: 'Could not open the Messages draft.' };
      }
    },
  });
  tools.open_admin_pane = tool({
    description: 'Ask the Admin workspace to open a page or verified record alongside this chat. Use only when the user asks to open, show, or jump to something in Admin. For a specific message, use its actual message ID to open Messages and jump to it. Supports one destination per turn. The workspace asks the user which pane it may close if the workspace is full.',
    inputSchema: agentNavigationInput,
    async execute(input) {
      if (opened) return { error: 'A pane has already been requested this turn.' };
      // Reserve the slot before looking up records, as tools can run concurrently.
      opened = true;
      try {
        const result = await resolveAgentNavigation(client, input);
        if ('error' in result) opened = false;
        return result;
      } catch {
        opened = false;
        return { error: 'Could not resolve the page or record.' };
      }
    },
  });
  tools.tag_admin_entity = tool({
    description: 'Verify an Altitutor record and return its marker for a clickable entity chip. Use a real record ID from the conversation or a tool result.',
    inputSchema: entityIdentity,
    async execute(input) {
      const { data, error } = await client.rpc('is_adminstaff_active');
      if (error || data !== true) throw new Error('Administrator access required.');
      const details = await agentEntityInfo(client, input);
      if (!details) return { error: 'Record unavailable.' };
      return agentReference(details.entity);
    },
  });
  return tools;
}

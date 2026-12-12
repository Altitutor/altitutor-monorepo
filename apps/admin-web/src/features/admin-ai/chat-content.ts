import type { JSONContent } from '@altitutor/ui';
import type { UIMessage } from 'ai';
import { z } from 'zod';

export const entityType = z.enum([
  'student', 'parent', 'staff', 'class', 'session', 'subject', 'task', 'issue',
  'project', 'topic', 'file', 'note', 'invoice', 'message', 'email', 'adminShift', 'tutorLog',
]);
const guid = z.guid();
export const entityIdentity = z.object({
  type: entityType,
  id: z.string().min(1).max(512).regex(/^[A-Za-z0-9_+=/-]+$/u),
}).refine(({ type, id }) => type === 'email' || guid.safeParse(id).success, { path: ['id'], message: 'Invalid record ID.' });
export const entityReference = entityIdentity.safeExtend({ label: z.string().min(1).max(160) });
export type AgentEntity = z.infer<typeof entityReference>;

export const composerDocument = z.json().refine((document) =>
  Boolean(document && typeof document === 'object' && !Array.isArray(document) &&
    document.type === 'doc' && Array.isArray(document.content) && JSON.stringify(document).length <= 24000),
);

const activitySchema = z.object({
  id: z.string().max(150),
  label: z.string().max(260),
  state: z.enum(['working', 'done', 'failed']),
  count: z.number().int().nonnegative().optional(),
});
export type AgentActivity = z.infer<typeof activitySchema>;

export const chatMetadata = z.object({
  document: composerDocument.optional(),
  entities: z.array(entityReference).max(24).optional(),
  skillRevisionIds: z.array(z.guid()).max(8).optional(),
  skillContextVersion: z.literal(1).optional(),
  liveDocumentRead: z.boolean().optional(),
  activities: z.array(activitySchema).max(24).optional(),
  progress: z.object({ phase: z.enum(['waiting', 'thinking']), revision: z.number().int().nonnegative() }).optional(),
});
export type AgentChatMessage = UIMessage<z.infer<typeof chatMetadata>>;

export function readComposer(document: z.output<typeof composerDocument>) {
  const seen = new Map<string, AgentEntity>();
  function visit(value: unknown, depth = 0): string {
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 20) return '';
    const node = value as JSONContent;
    if (node.type === 'mention') {
      const parsed = entityReference.safeParse(node.attrs);
      if (!parsed.success) return '';
      const { type, id, label } = parsed.data;
      seen.set(`${type}:${id}`, parsed.data);
      return '@' + label;
    }
    if (node.type === 'hardBreak') return '\n';
    if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
    const blocks = ['doc', 'listItem', 'taskItem', 'bulletList', 'orderedList', 'taskList', 'table'];
    const separator = node.type === 'tableRow' ? ' | ' : blocks.includes(node.type ?? '') ? '\n' : '';
    return Array.isArray(node.content) ? node.content.map((child) => visit(child, depth + 1)).join(separator) : '';
  }
  const text = visit(document).trim();
  return { text, mentions: [...seen.values()].slice(0, 8) };
}

function words(value: string) {
  return value.replace(/^admin_reporting\./, '').replaceAll('_', ' ');
}

export function describeAgentTool(name: string, input: unknown, entityLabel?: string) {
  const args = z.object({
    dataset: z.string().optional(), search: z.string().optional(), query: z.string().optional(),
    sql: z.string().optional(), kind: z.string().optional(), type: z.string().optional(),
    filters: z.array(z.object({ field: z.string() })).optional(),
    terms: z.array(z.string()).optional(),
  }).safeParse(input).data ?? {};
  const dataset = args.dataset && words(args.dataset.slice(0, 100));
  switch (name) {
    case 'discover_admin_data':
      return args.search ? `Find datasets about ${args.search.slice(0, 100)}` : 'Find reporting datasets';
    case 'describe_admin_dataset':
      return `Inspect ${dataset || 'reporting dataset'} fields`;
    case 'query_admin_reporting': {
      const sources = [...new Set(Array.from((args.sql ?? '').matchAll(/\badmin_reporting\."?([a-z_][a-z0-9_]*)/gi), ([, table]) => words(table)))];
      const verb = /\bcount\s*\(/i.test(args.sql ?? '') ? 'Count records in' : 'Query';
      return sources.length ? `${verb} ${sources.join(', ')}`.slice(0, 260) : 'Run a reporting query';
    }
    case 'search_admin_correspondence': {
      const terms = args.terms?.map((term) => `“${term}”`).join(', ');
      return terms ? `Search email, SMS and iMessage for ${terms}`.slice(0, 260) : 'Search email, SMS and iMessage';
    }
    case 'search_admin_entities': {
      const fields = args.filters?.map(({ field }) => words(field)).join(', ');
      return `Search ${dataset || 'records'}${args.query ? ` for “${args.query.slice(0, 100)}”` : ''}${fields ? ` by ${fields}` : ''}`.slice(0, 260);
    }
    case 'get_admin_entity': return entityLabel ? `Read ${entityLabel}` : `Read a record in ${dataset || 'Altitutor'}`;
    case 'find_admin_references': return 'Find references to a record';
    case 'read_admin_file': return 'Read file details';
    case 'get_admin_change_history': return `Read ${args.kind?.slice(0, 60) || 'record'} change history`;
    case 'open_admin_pane': return 'Open a workspace pane';
    case 'tag_admin_entity': return entityLabel ? `Link ${entityLabel}` : `Resolve ${args.type || 'record'} link`;
    default: return 'Check Altitutor records';
  }
}

export function readAgentToolParts(parts: UIMessage['parts']) {
  const entities = new Map<string, AgentEntity>();
  const activities: AgentActivity[] = [];
  for (const part of parts) {
    if (!('toolCallId' in part)) continue;
    const name = part.type === 'dynamic-tool' ? part.toolName : part.type.slice(5);
    const output = part.state === 'output-available' ? part.output : undefined;
    const fields = z.object({
      entity: entityReference.optional(),
      references: z.array(z.object({ entity: entityReference })).optional(),
      error: z.string().optional(),
      result: z.object({
        returnedRows: z.number().int().nonnegative().optional(),
        record: z.object({
          title: z.string().nullish(), name: z.string().nullish(),
          first_name: z.string().nullish(), last_name: z.string().nullish(),
        }).optional(),
      }).optional(),
    }).safeParse(output).data;
    for (const { entity } of fields?.references ?? []) entities.set(`${entity.type}:${entity.id}`, entity);
    if (fields?.entity) entities.set(`${fields.entity.type}:${fields.entity.id}`, fields.entity);
    const record = fields?.result?.record;
    const recordName = record?.title || record?.name || [record?.first_name, record?.last_name].filter(Boolean).join(' ');
    activities.push({
      id: part.toolCallId.slice(0, 150),
      label: describeAgentTool(name, part.input, fields?.entity?.label || recordName.slice(0, 160)),
      state: part.state === 'output-error' || part.state === 'output-denied' || fields?.error
        ? 'failed' : part.state === 'output-available' ? 'done' : 'working',
      count: fields?.result?.returnedRows,
    });
  }
  return { entities: [...entities.values()].slice(0, 24), activities: activities.slice(0, 24) };
}

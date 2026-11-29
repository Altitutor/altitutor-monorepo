import 'server-only';

import { z } from 'zod';
import { entityIdentity, type AgentEntity } from '../chat-content';

const datasetTypes: Readonly<Record<string, AgentEntity['type']>> = {
  students: 'student', parents: 'parent', staff: 'staff', classes: 'class',
  sessions: 'session', subjects: 'subject', tasks: 'task', issues: 'issue',
  projects: 'project', topics: 'topic', invoices: 'invoice', notes_documents: 'note',
  messages: 'message', email_messages: 'email', admin_shifts: 'adminShift', tutor_logs: 'tutorLog',
};

const idColumns = [...new Set(Object.values(datasetTypes))].map((type) => [
  type.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()) + '_id', type,
] as const);
const inputShape = z.object({ sql: z.string().optional(), dataset: z.string().optional() });
const resultShape = z.object({
  result: z.object({
    record: z.record(z.string(), z.unknown()).optional(),
    rows: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
});

export function toolReferenceCandidates(name: string, input: unknown, output: unknown) {
  if (!['query_admin_reporting', 'search_admin_entities', 'get_admin_entity'].includes(name)) return [];
  const args = inputShape.safeParse(input).data;
  const result = resultShape.safeParse(output).data?.result;
  if (!args || !result) return [];

  const names = args.dataset
    ? [args.dataset.trim().replace(/^admin_reporting\./i, '')]
    : [...new Set(Array.from((args.sql ?? '').matchAll(/\badmin_reporting\."?([a-z_][a-z0-9_]*)/gi), ([, table]) => table.toLowerCase()))];
  const types = names.flatMap((table) => Object.hasOwn(datasetTypes, table) ? [datasetTypes[table]] : []);
  const candidates = new Map<string, Pick<AgentEntity, 'type' | 'id'>>();
  for (const row of result.rows ?? (result.record ? [result.record] : [])) {
    const entries = types.length === 1 ? [...idColumns, ['id', types[0]] as const] : idColumns;
    for (const [column, type] of entries) {
      const entry = entityIdentity.safeParse({ type, id: row[column] });
      if (entry.success) candidates.set(`${type}:${entry.data.id}`, entry.data);
    }
    if (candidates.size >= 24) break;
  }
  return [...candidates.values()].slice(0, 24);
}

export function agentReference(entity: AgentEntity) {
  return { entity, marker: `[[entity:${entity.type}:${entity.id}]]` };
}

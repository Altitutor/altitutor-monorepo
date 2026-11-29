import { z } from 'zod';

export const agentWriteKinds = ['task', 'issue', 'project', 'document', 'note', 'folder', 'template'] as const;
export type AgentWriteKind = typeof agentWriteKinds[number];
export const agentWriteNames = agentWriteKinds.flatMap((kind) =>
  [`create_admin_${kind}`, `change_admin_${kind}`] as const,
);
export const agentWriteName = z.enum(agentWriteNames);
export type AgentWriteName = z.infer<typeof agentWriteName>;

export function describeWriteTool(tool: AgentWriteName) {
  const kind = tool.split('_')[2] as AgentWriteKind;
  return {
    create: tool.startsWith('create_'),
    kind,
    entityType: kind === 'document' ? 'note' : kind,
    noun: kind === 'template' ? 'rich-text template' : kind,
  };
}

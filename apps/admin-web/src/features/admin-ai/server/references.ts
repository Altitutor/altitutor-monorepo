import 'server-only';
import { referenceDetails } from '@/features/entity-references/server/details';
import { readComposer, type AgentEntity, type composerDocument } from '../chat-content';
import type { z } from 'zod';
import type { getAdminAiClient } from './settings';

type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;

export async function agentEntityInfo(client: AdminClient, entity: Pick<AgentEntity, 'type' | 'id'>) {
  const details = await referenceDetails(client, entity.type, entity.id).catch(() => null);
  if (!details?.title) return null;
  return {
    entity: { ...entity, label: details.title.slice(0, 160) },
    status: details.status?.slice(0, 60),
    fields: details.fields.filter(({ label }) => label !== 'Message' && label !== 'Email').slice(0, 3).map(({ label, value }) => ({
      label: label.slice(0, 60),
      value: value.slice(0, 120),
    })),
  };
}

export async function resolveAgentMentions(client: AdminClient, document: z.output<typeof composerDocument> | undefined) {
  if (!document) return [];
  const results = await Promise.all(readComposer(document).mentions.map((entity) => agentEntityInfo(client, entity)));
  return results.filter((result) => result !== null);
}

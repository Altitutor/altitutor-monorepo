import { z } from 'zod';

export const agentMessageDraft = z.object({
  id: z.guid(),
  actor: z.guid(),
  conversationId: z.guid(),
  contactId: z.guid().nullable(),
  senderId: z.guid(),
  destinationAddress: z.string().nullable(),
  body: z.string().trim().min(1).max(4000),
  expiresAt: z.number(),
});
export type AgentMessageDraft = z.infer<typeof agentMessageDraft>;

const draftKey = (id: string) => 'admin-agent-message-draft:' + id;

export function stageAgentMessageDraft(draft: AgentMessageDraft) {
  if (draft.expiresAt <= Date.now()) return false;
  try {
    sessionStorage.setItem(draftKey(draft.id), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function takeAgentMessageDraft(id: string, actor: string) {
  try {
    const raw = sessionStorage.getItem(draftKey(id));
    if (!raw) return null;
    sessionStorage.removeItem(draftKey(id));
    const draft = agentMessageDraft.safeParse(JSON.parse(raw)).data;
    return draft && draft.actor === actor && draft.expiresAt > Date.now() ? draft : null;
  } catch {
    return null;
  }
}

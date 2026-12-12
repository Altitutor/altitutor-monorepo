import { z } from 'zod';

const draftRecipient = z.object({
  contactId: z.guid(),
  studentId: z.guid().nullable(),
  parentId: z.guid().nullable(),
  staffId: z.guid().nullable(),
});

export type AgentDraftRecipient = z.infer<typeof draftRecipient>;

export function matchesAgentDraftRecipient(expected: AgentDraftRecipient, contact: {
  id: string;
  student_id: string | null;
  parent_id: string | null;
  staff_id: string | null;
}) {
  return expected.contactId === contact.id && expected.studentId === contact.student_id &&
    expected.parentId === contact.parent_id && expected.staffId === contact.staff_id;
}

const agentDraftSenderRoute = z.object({
  provider: z.enum(['IMESSAGE', 'TWILIO']),
  address: z.string().min(1),
});
export type AgentDraftSenderRoute = z.infer<typeof agentDraftSenderRoute>;

export const agentMessageDraft = z.object({
  id: z.guid(),
  actor: z.guid(),
  conversationId: z.guid(),
  contactId: z.guid().nullable(),
  groupChatId: z.string().min(1).nullable(),
  recipient: draftRecipient.nullable(),
  senderId: z.guid(),
  senderRoute: agentDraftSenderRoute,
  destinationAddress: z.string().nullable(),
  body: z.string().trim().min(1).max(4000),
  expiresAt: z.number(),
}).refine((draft) => (draft.recipient?.contactId ?? null) === draft.contactId &&
  Boolean(draft.groupChatId) !== Boolean(draft.contactId));
export type AgentMessageDraft = z.infer<typeof agentMessageDraft>;

const draftKey = (id: string, actor: string) => `admin-agent-message-draft:${actor}:${id}`;

export function stageAgentMessageDraft(draft: AgentMessageDraft) {
  if (draft.expiresAt <= Date.now()) return false;
  try {
    sessionStorage.setItem(draftKey(draft.id, draft.actor), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function takeAgentMessageDraft(id: string, actor: string) {
  try {
    const raw = sessionStorage.getItem(draftKey(id, actor));
    if (!raw) return null;
    sessionStorage.removeItem(draftKey(id, actor));
    const draft = agentMessageDraft.safeParse(JSON.parse(raw)).data;
    return draft && draft.actor === actor && draft.expiresAt > Date.now() ? draft : null;
  } catch {
    return null;
  }
}

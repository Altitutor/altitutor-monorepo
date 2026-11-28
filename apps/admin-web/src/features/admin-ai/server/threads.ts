import 'server-only';
import type { AgentReasoningEffort } from '../reasoning';
import { z } from 'zod';
import { chatMetadata } from '../chat-content';
import type { getAdminAiClient } from './settings';

type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;

export const chatMessage = z.object({
  id: z.string().min(1).max(100),
  role: z.enum(['user', 'assistant']),
  metadata: chatMetadata.optional(),
  parts: z.array(z.object({
    type: z.literal('text'),
    text: z.string().max(16000),
  })).min(1).max(8),
});

export type ChatMessage = z.infer<typeof chatMessage>;

export async function getChatThread(client: AdminClient, id: string) {
  const { data, error } = await client.from('admin_ai_chat_threads')
    .select('id, title, messages, updated_at, archived_at, model_profile_id, reasoning_effort').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const parsed = z.array(chatMessage).max(40).safeParse(data.messages);
  const messages = parsed.success && parsed.data.length % 2 === 0
    && parsed.data.every(({ role }, index) => role === (index % 2 === 0 ? 'user' : 'assistant'))
    ? parsed.data : [];
  return { ...data, messages };
}

export async function listChatThreads(client: AdminClient) {
  const { data, error } = await client.from('admin_ai_chat_threads')
    .select('id, title, first_message, pinned_at').is('archived_at', null).order('pinned_at', { ascending: false, nullsFirst: false }).order('updated_at', { ascending: false }).limit(30);
  if (error) throw error;
  return data;
}

export async function listArchivedChats(client: AdminClient, page: number) {
  const start = (page - 1) * 30;
  const { data, error } = await client.from('admin_ai_chat_threads')
    .select('id, title, archived_at')
    .not('archived_at', 'is', null)
    .order('archived_at', { ascending: false })
    .order('id')
    .range(start, start + 30);
  if (error) throw error;
  return { chats: data.slice(0, 30), hasMore: data.length > 30 };
}

export async function saveChatTurn(
  client: AdminClient,
  id: string,
  turn: [ChatMessage, ChatMessage],
  existing: Awaited<ReturnType<typeof getChatThread>>,
  modelProfileId: string,
  reasoningEffort: AgentReasoningEffort | null = null,
) {
  if (!existing) {
    const { error } = await client.from('admin_ai_chat_threads').insert({
      id,
      title: Array.from(turn[0].parts[0].text.trim()).slice(0, 100).join(''),
      first_message: turn[0].parts[0].text.trim(),
      model_profile_id: modelProfileId,
      reasoning_effort: reasoningEffort,
      messages: turn,
    });
    if (error) throw error;
    return;
  }
  const messages = boundedChatMessages(existing.messages, turn);

  const { error } = await client.from('admin_ai_chat_threads')
    .update({
      messages,
      model_profile_id: existing.model_profile_id ?? modelProfileId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .is('archived_at', null)
    .eq('updated_at', existing.updated_at)
    .select('id')
    .single();
  if (error) throw error;
}

export function boundedChatMessages(messages: ChatMessage[], turn: [ChatMessage, ChatMessage]) {
  const result = [...messages, ...turn].slice(-40);
  while (Buffer.byteLength(JSON.stringify(result)) > 500000) result.splice(0, 2);
  return result;
}

export function selectChatContext(messages: ChatMessage[]) {
  let remaining = 32000;
  let start = messages.length;
  while (start >= 2) {
    const turn = messages.slice(start - 2, start);
    remaining -= turn.flatMap(({ parts }) => parts).reduce((sum, { text }) => sum + text.length, 0);
    if (remaining < 0) break;
    start -= 2;
  }
  return messages.slice(start);
}

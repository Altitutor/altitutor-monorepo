import { z } from 'zod';

export const reasoningEffortSchema = z.enum(['low', 'medium', 'high']);
export type AgentReasoningEffort = z.infer<typeof reasoningEffortSchema>;

const supportedModels = new Set([
  'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-5.4',
]);

export function supportsAgentReasoning(provider: string | null, model: string) {
  return (provider === 'openai' || provider === 'codex') && supportedModels.has(model);
}

export type AgentModelOption = { id: string; name: string; supportsReasoning: boolean };

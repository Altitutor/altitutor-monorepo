import { z } from 'zod';

export const reasoningEffortSchema = z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
export type AgentReasoningEffort = z.infer<typeof reasoningEffortSchema>;

export const reasoningLabels: Record<AgentReasoningEffort, string> = {
  none: 'None', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max',
};

const standard = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const modelEfforts: Readonly<Record<string, readonly AgentReasoningEffort[]>> = {
  'gpt-5.4': ['none', 'low', 'medium', 'high', 'xhigh'],
  'gpt-6-astra': standard,
  'gpt-6-sol': standard,
  'gpt-6-luna': ['none', ...standard],
  'gpt-6.1-terra': ['none', ...standard],
  'gpt-6.1-sol': standard,
  'gpt-6.2-sol': standard,
  'gpt-6.2-astra': standard,
};

export function agentReasoningOptions(provider: string | null, model: string): readonly AgentReasoningEffort[] {
  return provider === 'openai' || provider === 'codex' ? modelEfforts[model] ?? [] : [];
}

export type AgentModelOption = { id: string; name: string; reasoningOptions: readonly AgentReasoningEffort[] };

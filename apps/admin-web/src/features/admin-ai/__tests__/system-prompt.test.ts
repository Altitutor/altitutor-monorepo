import { agentSystemInstructions, defaultAgentSystemPrompt } from '../system-prompt';

it('uses the new default for installations still on the original seed', () => {
  const seeded = 'You are Altitutor’s assistant for staff. Use the available tools when an answer depends on Altitutor records. Explain data gaps, distinguish missing data from zero, and link to relevant records when available.';
  expect(agentSystemInstructions(seeded)).toBe(defaultAgentSystemPrompt);
});

it('uses exactly the saved guidance when staff edit the default', () => {
  const edited = defaultAgentSystemPrompt.replace('natural contractions and short paragraphs', 'short paragraphs');
  expect(agentSystemInstructions(edited)).toBe(edited);
});

it('uses published revisions for procedures in the default', () => {
  expect(defaultAgentSystemPrompt).toContain('currently published skill');
  expect(defaultAgentSystemPrompt).not.toContain('get_admin_entity');
});

/** @jest-environment node */
import { getAgentWriteProposals } from '../write-proposals';

jest.mock('server-only', () => ({}));

it('shows both the old value and an explicit Database cell clear in approval', async () => {
  const id = 'a5320000-0000-4000-8000-000000000045';
  const data = [{
    id, message_id: 'assistant-message', thread_id: id, tool_name: 'change_admin_database', target_id: id,
    state: 'pending', expires_at: new Date(Date.now() + 60_000).toISOString(),
    domain_review: { title: 'Fictional Database', field: 'Score', newValue: null, previousValue: 17 },
    properties: { operation: { type: 'set-cell', fieldId: id, recordId: id, value: null, expectedRevision: 3 } },
    previous_values: {}, domain_result: null, skill_revision_ids: [],
  }];
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data }) }) }) }) }),
  } as unknown as Parameters<typeof getAgentWriteProposals>[0];
  const [proposal] = await getAgentWriteProposals(client, id);
  expect(proposal.changes).toContainEqual({
    key: 'newValue', label: 'Value',
    before: { text: '17', chips: [] }, after: { text: 'Cleared', chips: [] },
  });
});

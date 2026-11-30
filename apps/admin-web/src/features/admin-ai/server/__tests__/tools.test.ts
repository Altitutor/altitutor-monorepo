/** @jest-environment node */
import { z } from 'zod';
import { defineAdminTools } from '@/features/admin-mcp/server/register-tools';
import { adminChatTools } from '../tools';

jest.mock('server-only', () => ({}));
jest.mock('@/features/admin-mcp/server/register-tools', () => ({ defineAdminTools: jest.fn() }));
jest.mock('../references', () => ({ agentEntityInfo: jest.fn().mockResolvedValue(null) }));

it('keeps a procedure readable and marks a preview when the full document exceeds the chat tool limit', async () => {
  const id = '00000000-0000-0000-0000-000000000001';
  const content = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Read the timetable. '.repeat(1500) }] }],
  };
  jest.mocked(defineAdminTools).mockImplementation((register) => register('get_admin_entity', {
    description: 'Read an entity.',
    inputSchema: z.object({ dataset: z.string(), id: z.string() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => ({
    content: [],
    structuredContent: { result: { dataset: 'notes_documents', revision: '1', record: { id, title: 'Timetable procedure', content } } },
  })));
  const client = { rpc: jest.fn().mockResolvedValue({ data: true }) } as unknown as Parameters<typeof adminChatTools>[0];
  const tool = adminChatTools(client).get_admin_entity;
  const result = await tool.execute?.({ dataset: 'notes_documents', id }, { toolCallId: 'procedure', messages: [], context: undefined });
  expect(result).toMatchObject({
    result: {
      dataset: 'notes_documents',
      record: { id, title: 'Timetable procedure', content: expect.stringContaining('Read the timetable.') },
      contentPreview: true,
      truncated: true,
    },
  });
});

/** @jest-environment node */
import { z } from 'zod';
import { defineAdminTools } from '@/features/admin-mcp/server/register-tools';
import { adminChatFilesReads } from '../files-tools';
import { adminChatTools } from '../tools';
import { agentEntityInfo } from '../references';
import { readAgentPaneTarget } from '../../navigation';

jest.mock('server-only', () => ({}));
jest.mock('@/features/admin-mcp/server/register-tools', () => ({ defineAdminTools: jest.fn() }));
jest.mock('../references', () => ({ agentEntityInfo: jest.fn().mockResolvedValue(null) }));

const id = '00000000-0000-0000-0000-000000000001';
const options = { toolCallId: 'test', messages: [], context: undefined };

it('uses metadata only for a live Files Document even when the caller requests full content', async () => {
  jest.mocked(defineAdminTools).mockImplementation((register) => register('get_admin_entity', {
    description: 'Read an entity.',
    inputSchema: z.object({ dataset: z.string(), id: z.string(), full: z.boolean() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ full }) => ({
    content: [],
    structuredContent: { result: {
      dataset: 'notes_documents', record: { id, title: 'Timetable procedure', ...(full ? { content: 'Unpublished instructions' } : {}) },
    } },
  })));
  const client = { rpc: jest.fn().mockResolvedValue({ data: true }) } as unknown as Parameters<typeof adminChatTools>[0];
  const result = await adminChatTools(client).get_admin_entity.execute?.({ dataset: 'notes_documents', id, full: true }, options);
  expect(result).toEqual({
    result: { dataset: 'notes_documents', record: { id, title: 'Timetable procedure' } },
  });
});

it('only advertises enabled operational writes and returns the proposal receipt', async () => {
  const client = {} as Parameters<typeof adminChatTools>[0];
  const propose = jest.fn().mockResolvedValue(id);
  const tools = adminChatTools(client, { enabled: new Set(['create_admin_database']), propose });
  expect(tools.create_admin_database).toBeDefined();
  expect(tools.unenrol_admin_student).toBeUndefined();
  expect(tools.draft_admin_message).toBeDefined();
  const input = { name: 'Fictional Database', folderId: null };
  expect(await tools.create_admin_database.execute?.(input, options)).toEqual({ proposalId: id });
  expect(propose).toHaveBeenCalledWith('create_admin_database', input);
});

it('returns the ordinary AdminWeb review link when a billing proposal is blocked', async () => {
  const client = {} as Parameters<typeof adminChatTools>[0];
  const session = '/sessions/' + id;
  const propose = jest.fn().mockRejectedValue(new Error('An explicit keep-charge absence conflicts. Review ' + session + '.'));
  const tools = adminChatTools(client, { enabled: new Set(['unenrol_admin_student']), propose });
  expect(await tools.unenrol_admin_student.execute?.({
    id, student_id: id, enrolment_id: id, effective_date: '2026-12-12', reason: 'Changed availability',
  }, options)).toEqual({
    error: 'An explicit keep-charge absence conflicts. Review ' + session + '.',
    manualReviewLinks: [session],
  });
});

it('opens the verified Student Billing tab without relying on model-generated text', async () => {
  const propose = jest.fn().mockRejectedValue(new Error(
    'An existing billing account is required. Review /students/' + id + '?tab=billing.',
  ));
  jest.mocked(agentEntityInfo).mockResolvedValueOnce({ entity: { id, type: 'student', label: 'Fictional Student' } } as
    NonNullable<Awaited<ReturnType<typeof agentEntityInfo>>>);
  const tools = adminChatTools({} as Parameters<typeof adminChatTools>[0], {
    enabled: new Set(['enrol_admin_student']), propose,
  });
  const output = await tools.enrol_admin_student.execute?.({ id, student_id: id, effective_date: '2027-01-08' }, options);
  const href = '/students/' + id + '?tab=billing';
  expect(output).toMatchObject({ manualReviewLinks: [href], pane: { title: 'Student Billing', href } });
  expect(readAgentPaneTarget([{
    type: 'dynamic-tool', toolName: 'enrol_admin_student', state: 'output-available', toolCallId: 'test', input: {}, output,
  }])).toEqual({ title: 'Student Billing', href });
});

it.each(['role','status','login'] as const)('opens native Staff creation for a requested %s without making a proposal', async (reviewInStaff) => {
  const propose = jest.fn();
  const tools = adminChatTools({} as Parameters<typeof adminChatTools>[0], {
    enabled: new Set(['create_admin_staff']), propose,
  });
  const output = await tools.create_admin_staff.execute?.({ reviewInStaff }, options);
  expect(readAgentPaneTarget([{
    type: 'dynamic-tool', toolName: 'create_admin_staff', state: 'output-available',
    toolCallId: 'test', input: { reviewInStaff }, output,
  }])).toEqual(reviewInStaff === 'login'
    ? { title: 'Create Staff for invitation', href: '/staff?create=login' }
    : { title: 'Create Staff', href: '/staff?create=1' });
  expect(propose).not.toHaveBeenCalled();
});

it('can read a live Document in a read-only turn without exposing workflow writes or message drafts', async () => {
  jest.mocked(defineAdminTools).mockImplementation((register) => register('get_admin_entity', {
    description: 'Read an entity.',
    inputSchema: z.object({ dataset: z.string(), id: z.string(), full: z.boolean() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ full }) => ({
    content: [],
    structuredContent: { result: { record: { id, ...(full ? { content: 'Factual handover note' } : {}) } } },
  })));
  const client = { rpc: jest.fn().mockResolvedValue({ data: true }) } as unknown as Parameters<typeof adminChatTools>[0];
  const tools = adminChatTools(client, {
    enabled: new Set(['create_admin_database']),
    propose: jest.fn(),
  }, new Set(), true);
  expect(tools.create_admin_database).toBeUndefined();
  expect(tools.draft_admin_message).toBeUndefined();
  expect(await tools.get_admin_entity.execute?.({ dataset: 'notes_documents', id, full: true }, options))
    .toEqual({ result: { record: { id, content: 'Factual handover note' } } });
});


it('only exposes the cited live Document and its existing change tool in an amendment turn', async () => {
  const other = '00000000-0000-0000-0000-000000000002';
  const runRead = jest.fn(async ({ id: target, full }) => ({
    content: [],
    structuredContent: { result: { record: { id: target, ...(full ? { content: 'Keep this existing sentence.' } : {}) } } },
  }));
  jest.mocked(defineAdminTools).mockImplementation((register) => {
    register('get_admin_entity', {
      description: 'Read an entity.',
      inputSchema: z.object({ dataset: z.string(), id: z.string(), full: z.boolean() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, runRead);
    register('change_admin_document', {
      description: 'Propose a Document change.',
      inputSchema: z.object({ id: z.string(), revision: z.string(), changes: z.object({ content: z.string() }), idempotencyKey: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, jest.fn());
  });
  const client = { rpc: jest.fn().mockResolvedValue({ data: true }) } as unknown as Parameters<typeof adminChatTools>[0];
  const propose = jest.fn().mockResolvedValue(id);
  const tools = adminChatTools(client, {
    enabled: new Set(['change_admin_document', 'create_admin_database']), propose,
  }, new Set(), false, id);
  expect(tools.create_admin_database).toBeUndefined();
  expect(tools.draft_admin_message).toBeUndefined();
  expect(await tools.get_admin_entity.execute?.({ dataset: 'notes_documents', id, full: true }, options))
    .toMatchObject({ result: { record: { content: 'Keep this existing sentence.' } } });
  expect(await tools.get_admin_entity.execute?.({ dataset: 'notes_documents', id: other, full: true }, options))
    .toEqual({ result: { record: { id: other } } });
  const change = { revision: '1', changes: { content: 'Keep this existing sentence. Add a fixture sentence.' } };
  expect(await tools.change_admin_document.execute?.({ id: other, ...change }, options))
    .toEqual({ error: 'Review or edit the Document cited in this request.' });
  expect(await tools.change_admin_document.execute?.({ id, ...change }, options)).toEqual({ proposalId: id });
  expect(propose).toHaveBeenCalledTimes(1);
  expect(propose).toHaveBeenCalledWith('change_admin_document', { id, ...change });
});

it('finds named folders in the same authorised source used by Files', async () => {
  const folder = { id, name: 'Fictional % folder', folder_id: null, deleted_at: null };
  const page = { select: jest.fn().mockReturnThis(), is: jest.fn().mockReturnThis(), ilike: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), range: jest.fn().mockResolvedValue({ data: [folder], error: null }) };
  const from = jest.fn().mockReturnValue(page);
  const client = { from } as unknown as Parameters<typeof adminChatFilesReads>[0];
  const result = await adminChatFilesReads(client).find_admin_files_item.execute?.({ kind: 'folder', query: 'Fictional %', offset: 0 }, options);
  expect(from).toHaveBeenCalledWith('notes_folders');
  expect(page.select).toHaveBeenCalledWith('id,name,folder_id:parent_id,deleted_at');
  expect(page.is).toHaveBeenCalledWith('deleted_at', null);
  expect(page.ilike).toHaveBeenCalledWith('name', '%Fictional \\%%');
  expect(result).toEqual({ items: [{ ...folder, kind: 'folder' }], nextOffset: null });
});

it.each(['database', 'workbook'] as const)('filters trashed %s items before paginating', async (kind) => {
  const page = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), is: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), range: jest.fn().mockResolvedValue({ data: [], error: null }) };
  const from = jest.fn().mockReturnValue(page);
  const client = { from } as unknown as Parameters<typeof adminChatFilesReads>[0];
  await adminChatFilesReads(client).find_admin_files_item.execute?.({ kind, offset: 20 }, options);
  expect(from).toHaveBeenCalledWith('vadmin_workspace_items');
  expect(page.eq).toHaveBeenCalledWith('kind', kind);
  expect(page.is).toHaveBeenCalledWith('deleted_at', null);
  expect(page.is.mock.invocationCallOrder[0]).toBeLessThan(page.range.mock.invocationCallOrder[0]);
  expect(page.range).toHaveBeenCalledWith(20, 40);
});

it.each([true, false])('blocks proposals and message drafts until the discovered procedure is fully read (revoked=%s)', async (revoked) => {
  const revisionId = '11111111-1111-4111-8111-111111111111';
  const snapshot = { document_id: id, title: 'Fictional Roster', description: 'Published procedure',
    document_revision: 4, content: 'A'.repeat(14000) + 'The last instruction.' };
  const current = jest.fn().mockResolvedValue({ data: snapshot, error: null });
  const client = {
    rpc: jest.fn().mockResolvedValue({ data: [{ id: revisionId }], error: null }),
    from: jest.fn(() => ({ select: () => ({ eq: () => ({ is: () => ({ maybeSingle: current }) }) }) })),
  } as unknown as Parameters<typeof adminChatTools>[0];
  const propose = jest.fn().mockResolvedValue(id);
  const revisions = new Set<string>();
  const tools = adminChatTools(client, { enabled: new Set(['create_admin_database']), propose }, revisions);
  await tools.list_approved_admin_skills.execute?.({ terms: ['Fictional Roster'], offset: 0 }, options);
  expect(await tools.read_approved_admin_skill.execute?.({ revisionId, page: 1 }, options)).toMatchObject({ nextPage: 2 });
  const proposal = () => tools.create_admin_database.execute?.({ name: 'Fictional Database', folderId: null }, options);
  const draft = () => tools.draft_admin_message.execute?.({ conversationId: id, body: 'Fictional text' }, options);
  const blocked = { error: 'Finish reading the current published procedure or ask the operator to review it in Files.' };
  expect(await proposal()).toEqual(blocked);
  expect(await draft()).toEqual(blocked);
  expect(propose).not.toHaveBeenCalled();
  expect(client.from).toHaveBeenCalledTimes(1);
  if (revoked) current.mockResolvedValue({ data: null, error: null });
  await tools.read_approved_admin_skill.execute?.({ revisionId, page: 2 }, options);
  expect(await proposal()).toEqual(revoked ? blocked : { proposalId: id });
  if (revoked) expect(await draft()).toEqual(blocked);
  expect(revisions.has(revisionId)).toBe(!revoked);
  expect(propose).toHaveBeenCalledTimes(revoked ? 0 : 1);
});

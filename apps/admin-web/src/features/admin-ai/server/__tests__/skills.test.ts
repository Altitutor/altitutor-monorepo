/** @jest-environment node */
import type { ChatMessage } from '../threads';
import type { getAdminAiClient } from '../settings';
import { adminChatSkillTools, checkPublishedProcedure, currentSkillContext, hasAmbiguousPublishedProcedureList, isDocumentReadRequest, namedPublishedProcedures, requestsPublishedProcedure, resolveNamedPublishedProcedure } from '../skills';

jest.mock('server-only', () => ({}));

const live = '11111111-1111-4111-8111-111111111111';
const revoked = '22222222-2222-4222-8222-222222222222';

function turn(id: string, skillRevisionIds: string[]): ChatMessage[] {
  return [
    { id: id + '-request', role: 'user', parts: [{ type: 'text', text: id }] },
    { id: id + '-answer', role: 'assistant', metadata: { skillRevisionIds, skillContextVersion: 1 }, parts: [{ type: 'text', text: id + ' procedure' }] },
  ];
}

it('preserves earlier intent while requiring fresh invocation and removing revoked guidance', async () => {
  const client = {
    from: () => ({ select: () => ({ in: () => ({ is: async () => ({ data: [{ id: live }] }) }) }) }),
  } as unknown as NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;
  const activeTurn = turn('active', [live]);
  const staleTurn = turn('stale', [revoked]);
  const staleContinuation = turn('stale continuation', [revoked]);
  const result = await currentSkillContext(client, [...activeTurn, ...staleTurn, ...staleContinuation]);
  expect(result).toEqual({ messages: [activeTurn[0]], unavailable: true });
});

it('allows explicit document reading without classifying a procedure request as a full live Document read', () => {
  expect(isDocumentReadRequest('Please summarize the Document about the timetable.', false)).toBe(true);
  expect(isDocumentReadRequest('Show me the policy.', true)).toBe(true);
  expect(isDocumentReadRequest('What does the timetable document say?', false)).toBe(true);
  expect(isDocumentReadRequest('Use the policy document to update this student.', true)).toBe(false);
  expect(isDocumentReadRequest('Read the published procedure document and create the Staff record.', true)).toBe(false);
  expect(isDocumentReadRequest('Read the unpublished procedure document and create the Staff record.', true)).toBe(true);
});

it('keeps live Document answers in read-only context and omits them from writable turns', async () => {
  const client = {} as Parameters<typeof currentSkillContext>[0];
  const summary = turn('ordinary document', []);
  summary[1].metadata = { liveDocumentRead: true, skillContextVersion: 1 };
  const unrelated = turn('unrelated', []);
  const legacy = turn('legacy live procedure', []);
  delete legacy[1].metadata;
  await expect(currentSkillContext(client, [...legacy, ...summary, ...unrelated]))
    .resolves.toEqual({ messages: [legacy[0], summary[0], ...unrelated], unavailable: false });
  await expect(currentSkillContext(client, [...summary, ...unrelated], true))
    .resolves.toEqual({ messages: [...summary, ...unrelated], unavailable: false });
});

it('does not carry a full set of prior skills into the current turn', async () => {
  const revisions = Array.from({ length: 8 }, (_, index) => `fictional-revision-${index}`);
  const previous = turn('prior procedures', revisions);
  const client = {
    from: () => ({ select: () => ({ in: () => ({ is: async () => ({ data: revisions.map((id) => ({ id })) }) }) }) }),
  } as unknown as Parameters<typeof currentSkillContext>[0];
  await expect(currentSkillContext(client, previous)).resolves.toEqual({ messages: [previous[0]], unavailable: false });
});

it('requires the exact current explicitly named skill before preparing an action', async () => {
  const [title] = namedPublishedProcedures('Use the published Weekend Roster skill and update this Class.');
  expect(title).toBe('Weekend Roster');
  expect(namedPublishedProcedures('Read the approved skill “Weekend Roster” and create a Staff record.')).toEqual([title]);
  expect(namedPublishedProcedures('Use the published procedure Weekend Roster')).toEqual([title]);
  expect(namedPublishedProcedures('Use Weekend Roster skill to add Staff.')).toEqual([title]);
  expect(namedPublishedProcedures('Use the skill ‘Weekend Roster’ to add Staff.')).toEqual([title]);
  expect(namedPublishedProcedures('Use the skill “Weekend Roster” to add Staff.')).toEqual([title]);
  expect(namedPublishedProcedures('Use the published skill ‘Weekend Roster’ to add Staff.')).toEqual([title]);
  expect(namedPublishedProcedures("Use approved skills ‘Weekend Roster’, “Billing A” and 'Billing B'."))
    .toEqual([title, 'Billing A', 'Billing B']);
  expect(namedPublishedProcedures('Invoke “Weekend Roster” skill to add Staff.')).toEqual([title]);
  expect(namedPublishedProcedures('Use the published staff procedure “Weekend Roster” before adding Class Staff.')).toEqual([title]);
  expect(namedPublishedProcedures('Read the published procedure document and create a Staff record.')).toEqual([]);
  expect(namedPublishedProcedures('Use the published procedure Weekend Roster and the published Morning Roster skill.'))
    .toEqual(['Morning Roster', title]);
  expect(namedPublishedProcedures('Use published skills “Weekend Roster” and “Morning Roster” to create a Staff record.'))
    .toEqual([title, 'Morning Roster']);
  expect(hasAmbiguousPublishedProcedureList('Use published skills Weekend Roster and Morning Roster.')).toBe(true);
  expect(hasAmbiguousPublishedProcedureList('Use published skills “Weekend Roster” and “Morning Roster”.')).toBe(false);
  expect(hasAmbiguousPublishedProcedureList('Use the published procedures “Billing A”, “Billing B” and Billing C before logging the absence.')).toBe(true);
  expect(hasAmbiguousPublishedProcedureList('Use the published procedure “Weekend Roster” and then update the Class.')).toBe(false);
  expect(hasAmbiguousPublishedProcedureList('Use published skills for Staff rostering.')).toBe(false);
  expect(namedPublishedProcedures('Use the published procedures “Billing A”, “Billing B”, and “Billing C” before updating.'))
    .toEqual(['Billing A', 'Billing B', 'Billing C']);
  expect(hasAmbiguousPublishedProcedureList('Use published procedure Alpha and Beta before changing the booking.')).toBe(true);
  expect(hasAmbiguousPublishedProcedureList('Use published procedure Alpha and update the booking.')).toBe(false);
  expect(hasAmbiguousPublishedProcedureList('Use published procedure Alpha and the published procedure Beta.')).toBe(false);
  const mockSearch = jest.fn().mockResolvedValue({ data: [{ id: live, title: 'Other published skill' }], error: null });
  const client = { rpc: mockSearch } as unknown as Parameters<typeof currentSkillContext>[0];
  const noMatch = await resolveNamedPublishedProcedure(client, title);
  expect(noMatch).toBeNull();
  expect(() => checkPublishedProcedure(new Set([live]), [noMatch])).toThrow('requested published procedure');
  mockSearch.mockResolvedValue({ data: [{ id: live, title }], error: null });
  const exactMatch = await resolveNamedPublishedProcedure(client, title);
  expect(exactMatch).toBe(live);
  expect(() => checkPublishedProcedure(new Set([revoked]), [exactMatch])).toThrow('requested published procedure');
  expect(() => checkPublishedProcedure(new Set([live]), [exactMatch])).not.toThrow();
  expect(() => checkPublishedProcedure(new Set([live]), [exactMatch, revoked])).toThrow('requested published procedure');
  expect(() => checkPublishedProcedure(new Set([live, revoked]), [exactMatch, revoked])).not.toThrow();
  mockSearch.mockResolvedValue({ data: [{ id: live, title }, { id: revoked, title }], error: null });
  expect(await resolveNamedPublishedProcedure(client, title)).toBeNull();
});

it.each([
  ['Invoke ‘Weekend Roster’ skill.', 'Weekend Roster'],
  ["Invoke 'Weekend Roster' skill.", 'Weekend Roster'],
  ['Use the skill ‘Tutor’s Guide’ to add Staff.', 'Tutor’s Guide'],
  ["Use the skill 'Tutor's Guide' to add Staff.", "Tutor's Guide"],
])('binds the exact requested title in %s', (request, title) => {
  expect(requestsPublishedProcedure(request)).toBe(true);
  expect(namedPublishedProcedures(request)).toEqual([title]);
});

it('binds every quoted title before the skill label', () => {
  expect(namedPublishedProcedures('Invoke ‘Weekend Roster’, “Billing Guide”, and ‘Tutor’s Guide’ skills.'))
    .toEqual(['Weekend Roster', 'Billing Guide', 'Tutor’s Guide']);
});

it('reads a long approved procedure from one immutable revision before allowing a proposal', async () => {
  const body = 'A'.repeat(13999) + '🧪' + 'Read this final instruction.';
  const snapshot = { document_id: live, title: 'Fictional Roster', description: 'Published procedure',
    document_revision: 4, content: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: body }] },
    ] } };
  const current = jest.fn().mockResolvedValue({ data: snapshot, error: null });
  const byId = jest.fn(() => ({ is: () => ({ maybeSingle: current }) }));
  const client = {
    rpc: async () => ({ data: [{ id: live }], error: null }),
    from: () => ({ select: () => ({ eq: byId }) }),
  } as unknown as Parameters<typeof adminChatSkillTools>[0];
  const invoked = new Set<string>();
  const { tools } = adminChatSkillTools(client, invoked);
  const context = { toolCallId: 'fictional-call', messages: [], context: {} };
  const read = (page: number) => tools.read_approved_admin_skill.execute!({ revisionId: live, page }, context);
  await tools.list_approved_admin_skills.execute!({ terms: ['Fictional Roster'], offset: 0 }, context);
  expect(await read(2)).toMatchObject({ error: expect.any(String), nextPage: 1 });
  expect(await read(1)).toMatchObject({ page: 1, nextPage: 2, revision: 4, procedure: body.slice(0, 14001) });
  expect(() => checkPublishedProcedure(invoked, [live])).toThrow('requested published procedure');
  expect(await read(2)).toMatchObject({ page: 2, nextPage: null, revision: 4, procedure: 'Read this final instruction.' });
  expect(byId.mock.calls).toEqual([['id', live], ['id', live]]);
  expect(() => checkPublishedProcedure(invoked, [live])).not.toThrow();
  current.mockResolvedValue({ data: null, error: null });
  expect(await read(2)).toMatchObject({ error: 'The published skill is unavailable. Search again for current guidance.' });
  expect(() => checkPublishedProcedure(invoked, [live])).toThrow('requested published procedure');
});

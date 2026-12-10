/** @jest-environment node */
import type { ChatMessage } from '../threads';
import type { getAdminAiClient } from '../settings';
import { currentSkillContext, isDocumentReadRequest } from '../skills';

jest.mock('server-only', () => ({}));

const live = '11111111-1111-4111-8111-111111111111';
const revoked = '22222222-2222-4222-8222-222222222222';

function turn(id: string, skillRevisionIds: string[]): ChatMessage[] {
  return [
    { id: id + '-request', role: 'user', parts: [{ type: 'text', text: id }] },
    { id: id + '-answer', role: 'assistant', metadata: { skillRevisionIds, skillContextVersion: 1 }, parts: [{ type: 'text', text: id + ' procedure' }] },
  ];
}

it('retains provenance of active current guidance and removes both turns derived from a revoked revision', async () => {
  const client = {
    from: () => ({ select: () => ({ in: () => ({ is: async () => ({ data: [{ id: live }] }) }) }) }),
  } as unknown as NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;
  const activeTurn = turn('active', [live]);
  const staleTurn = turn('stale', [revoked]);
  const staleContinuation = turn('stale continuation', [revoked]);
  const result = await currentSkillContext(client, [...activeTurn, ...staleTurn, ...staleContinuation]);
  expect(result).toEqual({ messages: activeTurn, revisions: new Set([live]), unavailable: true });
});

it('allows explicit document reading without classifying a procedure request as a full live Document read', () => {
  expect(isDocumentReadRequest('Please summarize the Document about the timetable.', false)).toBe(true);
  expect(isDocumentReadRequest('Show me the policy.', true)).toBe(true);
  expect(isDocumentReadRequest('What does the timetable document say?', false)).toBe(true);
  expect(isDocumentReadRequest('Use the policy document to update this student.', true)).toBe(false);
});

it('keeps live Document answers in read-only context and omits them from writable turns', async () => {
  const client = {} as Parameters<typeof currentSkillContext>[0];
  const summary = turn('ordinary document', []);
  summary[1].metadata = { liveDocumentRead: true, skillContextVersion: 1 };
  const unrelated = turn('unrelated', []);
  const legacy = turn('legacy live procedure', []);
  delete legacy[1].metadata;
  await expect(currentSkillContext(client, [...legacy, ...summary, ...unrelated]))
    .resolves.toEqual({ messages: unrelated, revisions: new Set(), unavailable: false });
  await expect(currentSkillContext(client, [...summary, ...unrelated], true))
    .resolves.toEqual({ messages: [...summary, ...unrelated], revisions: new Set(), unavailable: false });
});

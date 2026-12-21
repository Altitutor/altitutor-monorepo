/** @jest-environment node */
import { POST as presentQuestion } from '../route';
import { POST as presentContent } from '../content/route';
import { PUT as writeInk } from '../ink/route';

let configuredEnabled: boolean | null = null;
const databaseStandIn = jest.fn();
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }));
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (...args: unknown[]) => databaseStandIn(...args) }) }));
const sessionId = 'a5980000-0000-4000-8000-000000000072';
const blockId = 'a5980000-0000-4000-8000-000000000073';
const itemId = 'a5980000-0000-4000-8000-000000000074';
const params = { params: Promise.resolve({ sessionId }) };
const request = (method: string, value: unknown) => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast`, { method, body: JSON.stringify(value) });
beforeEach(() => {
  configuredEnabled = null;
  databaseStandIn.mockReset();
  databaseStandIn.mockImplementation(async (name: string) => configuredEnabled === true ? { data: name === 'ucat_online_cast_write_ink' ? null : 1, error: null } : { data: null, error: { code: '42501' } });
});
for (const [label, setting] of [['missing', null], ['disabled', false]] as const) {
  it(`DEV-598 propagates ${label} gate denial for every Tutor write`, async () => {
    configuredEnabled = setting;
    const responses = [
      await presentQuestion(request('POST', { blockId, questionId: itemId }), params),
      await presentContent(request('POST', { kind: 'lesson', blockId, itemId }), params),
      await presentContent(request('POST', { kind: 'trainer', blockId, itemId, moduleBlockId: null }), params),
      await writeInk(request('PUT', { blockId, questionId: itemId, generation: 1, strokes: [] }), params),
    ];
    expect(responses.map((response) => response.status)).toEqual([403, 403, 403, 403]);
    expect(responses.every((response) => response.headers.get('cache-control') === 'private, no-store')).toBe(true);
    expect(databaseStandIn.mock.calls.map(([name]) => name)).toEqual(['ucat_online_cast_present_question', 'ucat_online_cast_present_content', 'ucat_online_cast_present_content', 'ucat_online_cast_write_ink']);
  });
}
it('DEV-598 forwards all Tutor writes when the database stand-in is enabled', async () => {
  configuredEnabled = true;
  expect((await presentQuestion(request('POST', { blockId, questionId: itemId }), params)).status).toBe(200);
  expect((await presentContent(request('POST', { kind: 'lesson', blockId, itemId }), params)).status).toBe(200);
  expect((await presentContent(request('POST', { kind: 'trainer', blockId, itemId, moduleBlockId: null }), params)).status).toBe(200);
  expect((await writeInk(request('PUT', { blockId, questionId: itemId, generation: 1, strokes: [] }), params)).status).toBe(200);
});

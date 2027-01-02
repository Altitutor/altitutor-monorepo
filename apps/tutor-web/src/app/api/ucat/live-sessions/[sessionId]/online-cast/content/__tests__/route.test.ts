/** @jest-environment node */
import { POST } from '../route';
const claims = jest.fn(); const tutorCheck = jest.fn(); const serviceRpc = jest.fn();
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: () => claims() }, rpc: (...args: unknown[]) => tutorCheck(...args) }) }));
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (...args: unknown[]) => serviceRpc(...args) }) }));
const sessionId = 'a5980000-0000-4000-8000-000000000072';
const blockId = 'a5980000-0000-4000-8000-000000000073';
const itemId = 'a5980000-0000-4000-8000-000000000074';
const moduleBlockId = 'a5980000-0000-4000-8000-000000000075';
const params = { params: Promise.resolve({ sessionId }) };
const request = (body: unknown) => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast/content`, { method: 'POST', body: JSON.stringify(body) });
beforeEach(() => {
  claims.mockReset(); tutorCheck.mockReset(); serviceRpc.mockReset();
  claims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null });
  tutorCheck.mockResolvedValue({ data: true, error: null });
  serviceRpc.mockResolvedValue({ data: 7, error: null });
});
it('DEV-598 forwards a Lesson text selection with the authenticated actor', async () => {
  const response = await POST(request({ kind: 'lesson', blockId, itemId }), params);
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(serviceRpc).toHaveBeenCalledWith('ucat_online_cast_present_content', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_block_id: blockId, p_kind: 'lesson', p_item_id: itemId, p_module_block_id: null });
});
it.each(['file', 'video'] as const)('DEV-598 selects the exact Lesson %s placement for the authenticated tutor', async (kind) => {
  const response = await POST(request({ kind, blockId, itemId }), params);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ generation: 7 });
  expect(serviceRpc).toHaveBeenCalledWith('ucat_online_cast_present_media', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_block_id: blockId, p_module_block_id: itemId, p_kind: kind });
  expect((await POST(request({ kind, blockId, itemId, fileId: moduleBlockId }), params)).status).toBe(400);
  expect(serviceRpc).toHaveBeenCalledTimes(1);
});

it('DEV-598 forwards a trainer placement and fails closed on denied selection', async () => {
  const input = { kind: 'trainer', blockId, itemId, moduleBlockId };
  serviceRpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  expect((await POST(request(input), params)).status).toBe(403);
  expect(serviceRpc.mock.calls[0][1].p_module_block_id).toBe(moduleBlockId);
  expect((await POST(request({ ...input, actor: '00000000-0000-0000-0000-000000000001' }), params)).status).toBe(400);
  expect(serviceRpc).toHaveBeenCalledTimes(1);
});

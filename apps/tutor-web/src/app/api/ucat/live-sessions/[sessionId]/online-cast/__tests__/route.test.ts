/** @jest-environment node */
import { POST } from '../route';

const claims = jest.fn();
const tutorCheck = jest.fn();
const serviceRpc = jest.fn();
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: () => claims() }, rpc: (...args: unknown[]) => tutorCheck(...args) }) }));
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (...args: unknown[]) => serviceRpc(...args) }) }));

const sessionId = 'a5980000-0000-4000-8000-000000000072';
const body = { blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074' };
const params = { params: Promise.resolve({ sessionId }) };
const request = (input: unknown = body) => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast`, { method: 'POST', body: JSON.stringify(input) });

beforeEach(() => {
  claims.mockReset(); tutorCheck.mockReset(); serviceRpc.mockReset();
  claims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null });
  tutorCheck.mockResolvedValue({ data: true, error: null });
  serviceRpc.mockResolvedValue({ data: 1, error: null });
});

it('DEV-598 permits an assigned tutor to select a question without caching the response', async () => {
  const response = await POST(request(), params);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ generation: 1 });
});

it('DEV-598 rejects client-supplied actor identities and unauthorized tutors', async () => {
  expect((await POST(request({ ...body, actor: '10000000-0000-0000-0000-000000000001' }), params)).status).toBe(400);
  serviceRpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  expect((await POST(request(), params)).status).toBe(403);
  tutorCheck.mockResolvedValueOnce({ data: false, error: null });
  expect((await POST(request(), params)).status).toBe(403);
});

/** @jest-environment node */
import { NextRequest } from 'next/server';
import { GET } from './route';

const getUser = jest.fn();
const accessFailure = jest.fn();
const rpc = jest.fn();
const createSignedUrl = jest.fn();
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: () => getUser() } }) }));
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => rpc(...args), storage: { from: () => ({ createSignedUrl: (...args: unknown[]) => createSignedUrl(...args) }) } } }));
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: (...args: unknown[]) => accessFailure(...args) }));

const sessionId = 'a5980000-0000-4000-8000-000000000081';
const actor = '10000000-0000-0000-0000-000000000001';
const params = { params: Promise.resolve({ sessionId }) };
const file = { kind: 'file', bucket: 'ucat-learning', path: 'fixture/passage.pdf', filename: 'Reading passage.pdf' };
const request = () => new NextRequest(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast/file?generation=1`);

beforeEach(() => {
  getUser.mockReset(); accessFailure.mockReset(); rpc.mockReset(); createSignedUrl.mockReset();
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  accessFailure.mockResolvedValue(null);
  rpc.mockResolvedValue({ data: file, error: null });
  createSignedUrl.mockResolvedValue({ data: { signedUrl: 'http://localhost/storage/passage.pdf?token=fixture' }, error: null });
});

it('DEV-598 authorizes the current viewer and source again after signing a short-lived PDF URL', async () => {
  const response = await GET(request(), params);
  expect(response.status).toBe(307);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('location')).toBe('http://localhost/storage/passage.pdf?token=fixture');
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenNthCalledWith(1, 'ucat_online_cast_student_media', { p_actor_user_id: actor, p_session_id: sessionId, p_generation: 1 });
  expect(createSignedUrl).toHaveBeenCalledWith('fixture/passage.pdf', 60);
});

it('DEV-598 denies fresh access when removal occurs before or during signing', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  expect((await GET(request(), params)).status).toBe(403);
  expect(createSignedUrl).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: file, error: null }).mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  expect((await GET(request(), params)).status).toBe(403);
});

it('DEV-598 rejects a changed source after signing', async () => {
  rpc.mockResolvedValueOnce({ data: file, error: null }).mockResolvedValueOnce({ data: { ...file, path: 'fixture/other.pdf' }, error: null });
  const response = await GET(request(), params);
  expect(response.status).toBe(403);
  expect(response.headers.get('location')).toBeNull();
});

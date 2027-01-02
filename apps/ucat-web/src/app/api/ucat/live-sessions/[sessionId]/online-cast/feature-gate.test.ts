/** @jest-environment node */
import { GET } from './route';
let configuredEnabled: boolean | null = null;
const rpc = jest.fn();
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: '10000000-0000-0000-0000-000000000001' } }, error: null }) } }) }));
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => rpc(...args) } }));
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }));
const sessionId = 'a5980000-0000-4000-8000-000000000072';
const request = () => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast`);
const params = { params: Promise.resolve({ sessionId }) };
beforeEach(() => {
  configuredEnabled = null; rpc.mockReset();
  rpc.mockImplementation(async () => configuredEnabled === true ? { data: { status: 'waiting' }, error: null } : { data: null, error: { code: '42501' } });
});
for (const [label, setting] of [['missing', null], ['disabled', false]] as const) {
  it(`DEV-598 propagates ${label} gate denial for student snapshots`, async () => {
    configuredEnabled = setting;
    const response = await GET(request(), params);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ error: 'Cast unavailable' });
    expect(rpc).toHaveBeenCalledWith('ucat_online_cast_student_snapshot_with_media', { p_actor_user_id: '10000000-0000-0000-0000-000000000001', p_session_id: sessionId });
  });
}
it('DEV-598 forwards the enabled snapshot from the database stand-in', async () => {
  configuredEnabled = true;
  const response = await GET(request(), params);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'waiting' });
});

/** @jest-environment node */
jest.mock("@/lib/ucat/live-sessions/signup-access", () => ({ liveSignupAccessFailure: async () => null }));
import { createClient } from '@supabase/supabase-js';
import { GET } from './route';

let mockActor = '10000000-0000-0000-0000-000000000001';
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: mockActor } }, error: null }) } }) }));

const local = process.env.CAST_DB_INTEGRATION === '1';
(local ? describe : describe.skip)('DEV-598 local cast reader', () => {
  const sessionId = 'a5980000-0000-4000-8000-000000000022';
  const tutorId = '00000000-0000-0000-0000-000000000010';
  const blockId = 'a5980000-0000-4000-8000-000000000023';
  const studentId = '10000000-0000-0000-0000-000000000001';
  const outsiderId = '10000000-0000-0000-0000-000000000003';

  it('returns only the eligible student’s current rich projection', async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url?.startsWith('http://127.0.0.1:') || !key) throw new Error('Owned local database required');
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const block = await db.from('ucat_live_session_blocks').select('resource_id').eq('id', blockId).single();
    if (block.error || !block.data) throw new Error('Missing local cast fixture');
    const began = await db.rpc('ucat_live_cast_begin', { p_actor_user_id: tutorId, p_session_id: sessionId, p_block_id: blockId, p_question_id: block.data.resource_id });
    if (began.error || !Number.isSafeInteger(began.data)) throw new Error('Could not start local cast');
    const context = { params: Promise.resolve({ sessionId }) };
    const request = () => new Request(`http://localhost/cast?generation=${began.data}`);
    mockActor = studentId;
    const response = await GET(request(), context);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.promptRich.content[0].content[0].marks[0].type).toBe('bold');
    expect(JSON.stringify(body)).not.toContain('PRIVATE');
    mockActor = outsiderId;
    expect((await GET(request(), context)).status).toBe(403);
  });
});

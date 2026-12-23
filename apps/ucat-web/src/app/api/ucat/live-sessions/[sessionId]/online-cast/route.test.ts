/** @jest-environment node */
import { GET } from './route';

const getUser = jest.fn();
const accessFailure = jest.fn();
const rpc = jest.fn();
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: () => getUser() } }) }));
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => rpc(...args) } }));
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: (...args: unknown[]) => accessFailure(...args) }));

const sessionId = 'a5980000-0000-4000-8000-000000000072';
const params = { params: Promise.resolve({ sessionId }) };
const request = () => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast`);
const presented = {
  status: 'presented', generation: 1, blockId: 'a5980000-0000-4000-8000-000000000073', revision: 1,
  questionId: 'a5980000-0000-4000-8000-000000000074',
  ink: { generation: 1, blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', strokes: [{ region: 'prompt', tool: 'pen', colour: '#2563eb', points: [{ x: 0.2, y: 0.4 }] }] },
  content: { stem: 'Every clinician has completed safety training.', prompt: 'Which conclusion follows?', options: ['Every clinician is trained.'], stemRich: null, promptRich: null, optionsRich: [null] },
};

beforeEach(() => {
  getUser.mockReset(); accessFailure.mockReset(); rpc.mockReset();
  getUser.mockResolvedValue({ data: { user: { id: '10000000-0000-0000-0000-000000000001' } }, error: null });
  accessFailure.mockResolvedValue(null);
  rpc.mockResolvedValue({ data: presented, error: null });
});

it('DEV-598 returns only a supported video embed and refuses an arbitrary source', async () => {
  const media = { status: 'media', generation: 2, blockId: presented.blockId, revision: 1, itemId: presented.questionId, kind: 'video', url: 'https://vimeo.com/123456' };
  rpc.mockResolvedValueOnce({ data: media, error: null });
  const allowed = await GET(request(), params);
  expect(allowed.status).toBe(200);
  expect((await allowed.json()).url).toBe('https://player.vimeo.com/video/123456');
  rpc.mockResolvedValueOnce({ data: { ...media, url: 'https://example.org/private' }, error: null });
  const rejected = await GET(request(), params);
  expect(rejected.status).toBe(500);
  expect(JSON.stringify(await rejected.json())).not.toContain('example.org');
});

it('DEV-598 returns an answer-free current snapshot without caching', async () => {
  const response = await GET(request(), params);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual(presented);
});

it('DEV-598 denies a removed student and a student who has not completed signup', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  expect((await GET(request(), params)).status).toBe(403);
  accessFailure.mockResolvedValueOnce(Response.json({ error: 'Complete signup' }, { status: 403 }));
  expect((await GET(request(), params)).status).toBe(403);
});

it('DEV-598 rejects stale ink returned by the database stand-in rather than forwarding it', async () => {
  rpc.mockResolvedValueOnce({ data: { ...presented, ink: { ...presented.ink, generation: 2 } }, error: null });
  const response = await GET(request(), params);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: 'Cast unavailable' });
});

it('DEV-598 rejects image URLs from the database stand-in rather than forwarding them', async () => {
  rpc.mockResolvedValueOnce({ data: { ...presented, content: { ...presented.content, stemRich: { type: 'image', attrs: { src: 'https://example.com/unlinked.png' } } } }, error: null });
  const response = await GET(request(), params);
  expect(response.status).toBe(500);
  expect(JSON.stringify(await response.json())).not.toContain('example.com');
});

it('DEV-598 rejects a snapshot containing private fields rather than forwarding it', async () => {
  rpc.mockResolvedValueOnce({ data: { ...presented, content: { ...presented.content, explanation: 'PRIVATE EXPLANATION' } }, error: null });
  const response = await GET(request(), params);
  expect(response.status).toBe(500);
  expect(JSON.stringify(await response.json())).not.toContain('PRIVATE EXPLANATION');
});

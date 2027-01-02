/** @jest-environment node */
import { GET } from './route';

const mockRead = jest.fn();
jest.mock('@/lib/ucat/live-sessions/cast-projection', () => ({ readLiveCastProjection: (...args: unknown[]) => mockRead(...args) }));

it('DEV-598 binds a student cast read to the requested session and generation', async () => {
  mockRead.mockResolvedValue(new Response(null, { status: 204 }));
  await GET(new Request('http://localhost/cast?generation=3'), { params: Promise.resolve({ sessionId: 'a5980000-0000-4000-8000-000000000022' }) });
  expect(mockRead).toHaveBeenCalledWith({ sessionId: 'a5980000-0000-4000-8000-000000000022', generation: 3 });
});

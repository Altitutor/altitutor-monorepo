/** @jest-environment node */
import { GET } from '../route'

const mockUser = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))

const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000003'
const moduleBlockId = 'a5980000-0000-4000-8000-000000000004'

it.each(['trainer-content', 'module-trainer-content'])('DEV-598 %s exposes trainer availability without the item bank', async (action) => {
  mockUser.mockResolvedValue({ data: { user: { id: '10000000-0000-0000-0000-000000000001' } }, error: null })
  mockRpc.mockResolvedValue({ data: { student_id: '10000000-0000-0000-0000-000000000002', trainer: { id: blockId, key: 'mental_maths', name: 'Mental maths' }, config: { time_limit_seconds: 60 }, items: [{ id: moduleBlockId, content: { expression: '12 × 5', answer: 60 } }] }, error: null })
  const query = new URLSearchParams({ blockId, ...(action === 'module-trainer-content' ? { moduleBlockId } : {}) })
  const response = await GET(new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/${action}?${query}`), { params: Promise.resolve({ sessionId, action }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ trainer: { key: 'mental_maths', name: 'Mental maths' }, hasItems: true })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})

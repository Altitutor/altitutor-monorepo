/** @jest-environment node */
import { GET, POST } from '../route'

const mockUser = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ getSupabaseServerClient: async () => ({ auth: { getUser: mockUser } }) }))
jest.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: { rpc: (...args: unknown[]) => mockRpc(...args) } }))
jest.mock('@/lib/ucat/live-sessions/signup-access', () => ({ liveSignupAccessFailure: async () => null }))
jest.mock('@/lib/ucat/practice-day-discount', () => ({ maybeGrantPracticeDayDiscount: jest.fn() }))

const sessionId = '50000000-0000-0000-0000-000000000005'
const context = (action: string) => ({ params: Promise.resolve({ sessionId, action }) })

it.each(['join', 'state'])('DEV-598 distinguishes unavailable authentication from denied access on %s', async (action) => {
  const request = new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/${action}`, { method: action === 'join' ? 'POST' : 'GET' })
  const handle = action === 'join' ? POST : GET
  mockUser.mockResolvedValueOnce({ data: { user: null }, error: { name: 'AuthRetryableFetchError' } }).mockResolvedValueOnce({ data: { user: null }, error: null })
  expect((await handle(request, context(action))).status).toBe(503)
  expect((await handle(request, context(action))).status).toBe(401)
  expect(mockRpc).not.toHaveBeenCalled()
})

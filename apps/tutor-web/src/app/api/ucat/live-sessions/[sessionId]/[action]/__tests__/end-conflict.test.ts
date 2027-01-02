/** @jest-environment node */
import { POST } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockCommand = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockCommand }) }))
const sessionId = '50000000-0000-0000-0000-000000000005'
const blockId = 'a5980000-0000-4000-8000-000000000008'
const commands = [
  { action: 'move', body: { expected_revision: 0, block_id: blockId } },
  { action: 'reorder', body: { expected_revision: 0, block_ids: [blockId] } },
  { action: 'append', body: { expected_revision: 0, placement: { resource_kind: 'skill-trainer', resource_id: 'a1000001-0000-4000-8000-000000000001' } } },
  { action: 'end', body: { expected_revision: 0 } },
]
beforeEach(() => { jest.clearAllMocks(); mockClaims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }); mockTutor.mockResolvedValue({ data: true, error: null }) })
it.each(commands)('DEV-598 distinguishes an ended session from denied authorization for $action', async ({ action, body }) => {
  const request = () => new Request(`https://localhost/api/ucat/live-sessions/${sessionId}/${action}`, { method: 'POST', body: JSON.stringify(body) })
  const context = () => ({ params: Promise.resolve({ sessionId, action }) })
  mockCommand.mockResolvedValueOnce({ error: { code: 'PT409', message: 'Session has ended' } }).mockResolvedValueOnce({ error: { code: '42501', message: 'Not assigned to this UCAT session' } })
  const conflict = await POST(request(), context())
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toEqual({ error: 'Session has ended' })
  const forbidden = await POST(request(), context())
  expect(forbidden.status).toBe(403)
  expect(await forbidden.json()).toEqual({ error: 'Not assigned to this UCAT session' })
})

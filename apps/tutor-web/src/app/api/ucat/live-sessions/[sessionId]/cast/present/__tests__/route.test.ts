/** @jest-environment node */
import { POST } from '../route'

let mockTutor = true
let mockOnline = false
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }) }, rpc: async () => ({ data: mockTutor, error: null }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: async (name: string) => ({ data: name === 'ucat_live_call_mode' ? mockOnline : 1, error: null }) }) }))
const sessionId = 'a5980000-0000-4000-8000-000000000031'
const context = { params: Promise.resolve({ sessionId }) }
const selection = { kind: 'question', blockId: 'a5980000-0000-4000-8000-000000000032', itemId: 'b6fca339-3b3c-21de-c209-df157db4c55d', moduleBlockId: null }
const request = (body: unknown) => new Request('http://localhost/cast/present', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
beforeEach(() => { mockTutor = true; mockOnline = false })

it('DEV-598 keeps online casting disabled and rejects a non-tutor', async () => {
  mockOnline = true
  expect((await POST(request(selection), context)).status).toBe(409)
  mockOnline = false
  mockTutor = false
  expect((await POST(request(selection), context)).status).toBe(403)
})

it('DEV-598 rejects client-supplied actor or unsupported source kinds', async () => {
  expect((await POST(request({ ...selection, actor: '10000000-0000-0000-0000-000000000001' }), context)).status).toBe(400)
  expect((await POST(request({ ...selection, kind: 'unknown' }), context)).status).toBe(400)
})

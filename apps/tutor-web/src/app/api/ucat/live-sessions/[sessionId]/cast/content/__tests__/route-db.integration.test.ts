/** @jest-environment node */
import { GET } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))
const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 local tutor cast content', () => {
  const sessionId = 'a5980000-0000-4000-8000-000000000022'
  const context = { params: Promise.resolve({ sessionId }) }
  const request = () => new Request('http://localhost/cast/content?generation=1')

  it('rejects a URL-only legacy image and an unassigned tutor', async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    mockActor = '00000000-0000-0000-0000-000000000010'
    const response = await GET(request(), context)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'Cast unavailable' })
    mockActor = '00000000-0000-0000-0000-000000000011'
    expect((await GET(request(), context)).status).toBe(403)
  })
})

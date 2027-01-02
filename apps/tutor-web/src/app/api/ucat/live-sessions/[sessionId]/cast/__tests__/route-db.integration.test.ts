/** @jest-environment node */
import { createClient } from '@supabase/supabase-js'
import { POST } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))

const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 local cast presenter', () => {
  const sessionId = 'a5980000-0000-4000-8000-000000000022'
  const blockId = 'a5980000-0000-4000-8000-000000000023'
  const assignedTutor = '00000000-0000-0000-0000-000000000010'
  const outsider = '00000000-0000-0000-0000-000000000011'

  it('allows only an assigned present tutor to start a cast', async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url?.startsWith('http://127.0.0.1:') || !key) throw new Error('Owned local database required')
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const block = await db.from('ucat_live_session_blocks').select('resource_id').eq('id', blockId).single()
    if (block.error || !block.data) throw new Error('Missing local cast fixture')
    const context = { params: Promise.resolve({ sessionId }) }
    const request = () => new Request('http://localhost/cast', { method: 'POST', body: JSON.stringify({ blockId, questionId: block.data.resource_id }) })
    mockActor = outsider
    expect((await POST(request(), context)).status).toBe(403)
    mockActor = assignedTutor
    expect((await POST(request(), context)).status).toBe(200)
  })
})

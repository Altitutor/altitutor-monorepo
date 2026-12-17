/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { GET } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))
const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 owned Lesson cast file', () => {
  it('opens the current linked file and denies a replaced file or unrelated tutor', async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    const service = getServiceRoleClient()
    const bytes = readFileSync(resolve(process.cwd(), '../marketing-web/public/resources/sace-aggregate-to-atar/2021-sace-aggregate-to-atar.pdf'))
    const upload = await service.storage.from('session-files').upload('fixture/passage.pdf', bytes, { contentType: 'application/pdf', upsert: true })
    expect(upload.error).toBeNull()
    const sessionId = 'a5980000-0000-4000-8000-000000000081'
    const context = { params: Promise.resolve({ sessionId }) }
    const request = () => new Request('http://localhost/cast/file?generation=1')
    try {
      mockActor = '00000000-0000-0000-0000-000000000010'
      const response = await GET(request(), context)
      expect(response.status).toBe(307)
      const location = response.headers.get('location')
      expect(location).toBeTruthy()
      expect(new URL(location!).hostname).toBe('127.0.0.1')
      const opened = await fetch(location!)
      expect(opened.status).toBe(200)
      expect(Buffer.from(await opened.arrayBuffer())).toEqual(bytes)
      const replaced = await service.from('ucat_learning_module_blocks').update({ file_id: 'a5980000-0000-4000-8000-000000000122' }).eq('id', 'a5980000-0000-4000-8000-000000000124')
      expect(replaced.error).toBeNull()
      expect((await GET(request(), context)).status).toBe(409)
      mockActor = '00000000-0000-0000-0000-000000000011'
      expect((await GET(request(), context)).status).toBe(403)
    } finally {
      const restored = await service.from('ucat_learning_module_blocks').update({ file_id: 'a5980000-0000-4000-8000-000000000121' }).eq('id', 'a5980000-0000-4000-8000-000000000124')
      expect(restored.error).toBeNull()
      const removed = await service.storage.from('session-files').remove(['fixture/passage.pdf'])
      expect(removed.error).toBeNull()
    }
  })
})

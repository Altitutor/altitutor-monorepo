/** @jest-environment node */
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { GET } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))
const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 owned presented-source API', () => {
  it('returns the current question without its solution and revokes access on content or actor changes', async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    const service = getServiceRoleClient()
    const sessionId = 'a5980000-0000-4000-8000-000000000031'
    const context = { params: Promise.resolve({ sessionId }) }
    const request = () => new Request('http://localhost/cast/source?generation=1')
    mockActor = '00000000-0000-0000-0000-000000000010'
    const response = await GET(request(), context)
    expect(response.status).toBe(200)
    const source = await response.json()
    expect(source.sourceKind).toBe('question')
    expect(source.projection.prompt).toBe('Which conclusion follows?')
    expect(JSON.stringify(source)).not.toContain('PRIVATE EXPLANATION')
    const original = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Which conclusion follows?' }] }] }
    try {
      const changed = await service.from('ucat_questions').update({ question_text: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A revised question.' }] }] } }).eq('id', source.itemId)
      expect(changed.error).toBeNull()
      expect((await GET(request(), context)).status).toBe(409)
    } finally {
      const restored = await service.from('ucat_questions').update({ question_text: original }).eq('id', source.itemId)
      expect(restored.error).toBeNull()
    }
    mockActor = '00000000-0000-0000-0000-000000000011'
    expect((await GET(request(), context)).status).toBe(403)
  })

  it('returns a canonical video embed and revokes it when its Lesson placement changes', async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    const service = getServiceRoleClient()
    const sessionId = 'a5980000-0000-4000-8000-000000000091'
    const context = { params: Promise.resolve({ sessionId }) }
    const request = () => new Request('http://localhost/cast/source?generation=1')
    const original = { url: 'https://youtu.be/dQw4w9WgXcQ', notes: 'PRIVATE EXPLANATION' }
    mockActor = '00000000-0000-0000-0000-000000000010'
    const response = await GET(request(), context)
    expect(response.status).toBe(200)
    const source = await response.json()
    expect(source.sourceKind).toBe('video')
    expect(source.videoUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(JSON.stringify(source)).not.toContain('PRIVATE EXPLANATION')
    try {
      const changed = await service.from('ucat_learning_module_blocks').update({ content: { ...original, url: 'https://vimeo.com/123456' } }).eq('id', 'a5980000-0000-4000-8000-000000000132')
      expect(changed.error).toBeNull()
      expect((await GET(request(), context)).status).toBe(409)
    } finally {
      const restored = await service.from('ucat_learning_module_blocks').update({ content: original }).eq('id', 'a5980000-0000-4000-8000-000000000132')
      expect(restored.error).toBeNull()
    }
    mockActor = '00000000-0000-0000-0000-000000000011'
    expect((await GET(request(), context)).status).toBe(403)
  })
})

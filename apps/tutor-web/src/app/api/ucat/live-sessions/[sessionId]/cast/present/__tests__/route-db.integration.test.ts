/** @jest-environment node */
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { GET } from '../../source/route'
import { POST } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))
const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 owned in-person source selection', () => {
  it('selects a current question, rejects online mode and denies another tutor', async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    const service = getServiceRoleClient()
    const sessionId = 'a5980000-0000-4000-8000-000000000031'
    const blockId = 'a5980000-0000-4000-8000-000000000032'
    const context = { params: Promise.resolve({ sessionId }) }
    const block = await service.from('ucat_live_session_blocks').select('resource_id').eq('id', blockId).single()
    expect(block.error).toBeNull()
    const request = () => new Request('http://localhost/cast/present', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'question', blockId, itemId: block.data!.resource_id, moduleBlockId: null }) })
    mockActor = '00000000-0000-0000-0000-000000000010'
    const selected = await POST(request(), context)
    expect(selected.status).toBe(200)
    const { generation } = await selected.json()
    const source = await GET(new Request(`http://localhost/cast/source?generation=${generation}`), context)
    expect(source.status).toBe(200)
    const body = await source.json()
    expect(body.itemId).toBe(block.data!.resource_id)
    expect(body.projection.prompt).toBe('Which conclusion follows?')
    expect(JSON.stringify(body)).not.toContain('PRIVATE EXPLANATION')
    const online = await service.from('ucat_live_session_delivery').upsert({ session_id: sessionId, online: true })
    expect(online.error).toBeNull()
    try {
      expect((await POST(request(), context)).status).toBe(409)
    } finally {
      const restored = await service.from('ucat_live_session_delivery').delete().eq('session_id', sessionId)
      expect(restored.error).toBeNull()
    }
    mockActor = '00000000-0000-0000-0000-000000000011'
    expect((await POST(request(), context)).status).toBe(409)
  })

  it('selects Lesson text, file, video, embedded question and queued trainer sources', async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    const sessionId = 'a5980000-0000-4000-8000-000000000091'
    const blockId = 'a5980000-0000-4000-8000-000000000092'
    const context = { params: Promise.resolve({ sessionId }) }
    const questionBlock = await getServiceRoleClient().from('ucat_live_session_blocks').select('resource_id').eq('id', 'a5980000-0000-4000-8000-000000000032').single()
    expect(questionBlock.error).toBeNull()
    const questionId = questionBlock.data!.resource_id
    const cases = [
      { kind: 'content', moduleBlockId: 'a5980000-0000-4000-8000-000000000141', expectedKind: 'content', expectedItem: 'a5980000-0000-4000-8000-000000000141' },
      { kind: 'file', moduleBlockId: 'a5980000-0000-4000-8000-000000000142', expectedKind: 'file', expectedItem: 'a5980000-0000-4000-8000-000000000142' },
      { kind: 'video', moduleBlockId: 'a5980000-0000-4000-8000-000000000132', expectedKind: 'video', expectedItem: 'a5980000-0000-4000-8000-000000000132' },
      { kind: 'question', moduleBlockId: 'a5980000-0000-4000-8000-000000000143', itemId: questionId, expectedKind: 'question', expectedItem: questionId },
      { kind: 'trainer', moduleBlockId: 'a5980000-0000-4000-8000-000000000144', itemId: 'b1000001-0000-4000-8000-000000000041', expectedKind: 'trainer', expectedItem: 'b1000001-0000-4000-8000-000000000041' },
    ]
    mockActor = '00000000-0000-0000-0000-000000000010'
    for (const { expectedKind, expectedItem, ...selection } of cases) {
      const request = new Request('http://localhost/cast/present', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...selection, blockId }) })
      const selected = await POST(request, context)
      expect(selected.status).toBe(200)
      const { generation } = await selected.json()
      const response = await GET(new Request(`http://localhost/cast/source?generation=${generation}`), context)
      expect(response.status).toBe(200)
      const source = await response.json()
      expect(source.sourceKind).toBe(expectedKind)
      expect(source.itemId).toBe(expectedItem)
      if (expectedKind === 'content') expect(source.projection.stem).toBe('Read the passage carefully.')
      if (expectedKind === 'file') expect(source.fileId).toBe('a5980000-0000-4000-8000-000000000145')
      if (expectedKind === 'video') expect(source.videoUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
      if (expectedKind === 'question') expect(source.projection.prompt).toBe('Which conclusion follows?')
      if (expectedKind === 'trainer') expect(source.projection.prompt).toBe('17 + 8')
      expect(JSON.stringify(source)).not.toContain('PRIVATE EXPLANATION')
    }
  })
})

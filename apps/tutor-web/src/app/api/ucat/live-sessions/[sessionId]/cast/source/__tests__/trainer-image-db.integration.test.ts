/** @jest-environment node */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { getServiceRoleClient } from '@/shared/lib/supabase/service-role'
import { POST } from '../../present/route'
import { GET } from '../route'

jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }) }, rpc: async () => ({ data: true, error: null }) }) }))
const local = process.env.CAST_DB_INTEGRATION === '1'
;(local ? describe : describe.skip)('DEV-598 source-stem trainer image signing', () => {
  it('signs the linked source image and stops signing after its link is removed', async () => {
    const localUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (!localUrl?.startsWith('http://127.0.0.1:')) throw new Error('Owned local database required')
    const service = getServiceRoleClient()
    const sessionId = 'a5980000-0000-4000-8000-000000000151'
    const blockId = 'a5980000-0000-4000-8000-000000000152'
    const itemId = 'b1000001-0000-4000-8000-000000000071'
    const fileId = 'a5980000-0000-4000-8000-000000000151'
    const path = 'fixture/training-diagram.png'
    const context = { params: Promise.resolve({ sessionId }) }
    const bytes = await readFile(resolve(process.cwd(), '../ucat-app/assets/images/icon.png'))
    const upload = await service.storage.from('ucat-images').upload(path, bytes, { contentType: 'image/png', upsert: true })
    expect(upload.error).toBeNull()
    const item = await service.from('ucat_skill_trainer_items').select('source_question_stem_id').eq('id', itemId).single()
    expect(item.error).toBeNull()
    const stemId = item.data!.source_question_stem_id!
    try {
      const selected = await POST(new Request('http://localhost/cast/present', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'trainer', blockId, itemId, moduleBlockId: null }) }), context)
      expect(selected.status).toBe(200)
      const { generation } = await selected.json()
      const getSource = () => GET(new Request(`http://localhost/cast/source?generation=${generation}`), context)
      const response = await getSource()
      expect(response.status).toBe(200)
      const source = await response.json()
      expect(source.sourceKind).toBe('trainer')
      expect(source.projection.prompt).toBe('clinical')
      expect(JSON.stringify(source)).not.toContain('occurrences')
      expect(JSON.stringify(source)).not.toContain('invalid.example')
      const image = source.projection.stemRich.content[1]
      expect(image.attrs.fileId).toBe(fileId)
      const signed = new URL(image.attrs.src)
      expect(signed.origin).toBe(new URL(localUrl).origin)
      expect(signed.pathname).toContain('/storage/v1/object/sign/ucat-images/fixture/training-diagram.png')
      const imageResponse = await fetch(signed)
      expect(imageResponse.status).toBe(200)
      expect(Buffer.from(await imageResponse.arrayBuffer())).toEqual(bytes)
      const removed = await service.from('question_stems_files').delete().eq('question_stem_id', stemId).eq('file_id', fileId)
      expect(removed.error).toBeNull()
      expect((await getSource()).status).toBe(409)
    } finally {
      const restored = await service.from('question_stems_files').upsert({ question_stem_id: stemId, file_id: fileId }, { onConflict: 'question_stem_id,file_id' })
      expect(restored.error).toBeNull()
      const removed = await service.storage.from('ucat-images').remove([path])
      expect(removed.error).toBeNull()
    }
  })
})

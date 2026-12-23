/** @jest-environment node */
import { GET } from '../route'

const mockSource = jest.fn()
const mockAssets = jest.fn()
let mockTutor = true
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }) }, rpc: async () => ({ data: mockTutor, error: null }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (name: string) => name === 'ucat_live_cast_presented_source' ? mockSource() : mockAssets(), storage: { from: () => ({ createSignedUrl: jest.fn() }) } }) }))
const sessionId = 'a5980000-0000-4000-8000-000000000051'
const blockId = 'a5980000-0000-4000-8000-000000000052'
const itemId = 'b6fca339-3b3c-21de-c209-df157db4c55d'
const context = { params: Promise.resolve({ sessionId }) }
const request = () => new Request('http://localhost/cast/source?generation=1')
const source = { sessionId, blockId, revision: 1, generation: 1, sourceKind: 'question', itemId, moduleBlockId: null, optionIds: ['option-a'], projection: { stem: '', prompt: 'Which conclusion follows?', options: ['Every clinician is trained.'], stemRich: null, promptRich: null, optionsRich: [null] } }

beforeEach(() => { mockTutor = true; mockSource.mockReset().mockResolvedValue({ data: source, error: null }); mockAssets.mockReset().mockResolvedValue({ data: [], error: null }) })

it('DEV-598 returns the authorized identity and projection without unrelated fields', async () => {
  mockSource.mockResolvedValue({ data: { ...source, answerKeyValue: 'PRIVATE ANSWER' }, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(source)
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
})

it('DEV-598 withholds prepared content if the selected source changes during preparation', async () => {
  mockSource.mockResolvedValueOnce({ data: source, error: null }).mockResolvedValueOnce({ data: { ...source, itemId: 'a5980000-0000-4000-8000-000000000102' }, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: 'Cast unavailable' })
})

it('DEV-598 rejects ambiguous option regions instead of returning them', async () => {
  mockSource.mockResolvedValue({ data: { ...source, optionIds: ['option-a', 'option-a'], projection: { ...source.projection, options: ['First', 'Second'], optionsRich: [null, null] } }, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(500)
  expect(await response.json()).toEqual({ error: 'Cast unavailable' })
})

it('DEV-598 exposes only a supported Lesson video embed and removes unrelated URL parameters', async () => {
  const video = { ...source, sourceKind: 'video', optionIds: [], videoUrl: 'https://youtu.be/dQw4w9WgXcQ?private=discard', projection: { stem: '', prompt: '', options: [], stemRich: null, promptRich: null, optionsRich: [] } }
  mockSource.mockResolvedValue({ data: video, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  expect((await response.json()).videoUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
  mockSource.mockResolvedValue({ data: { ...video, videoUrl: 'https://untrusted.example/video' }, error: null })
  expect((await GET(request(), context)).status).toBe(409)
})

it('DEV-598 rejects a caller-supplied source or a tutor without access', async () => {
  expect((await GET(new Request('http://localhost/cast/source?generation=1&itemId=' + itemId), context)).status).toBe(400)
  mockTutor = false
  expect((await GET(request(), context)).status).toBe(403)
})

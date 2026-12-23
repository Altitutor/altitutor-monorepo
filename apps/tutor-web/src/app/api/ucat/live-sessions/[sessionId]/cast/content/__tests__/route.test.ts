/** @jest-environment node */
import { GET } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
let mockAllowed = true
const mockProjection = jest.fn()
const mockAssets = jest.fn()
const mockSign = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: mockAllowed, error: null }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (name: string, args: unknown) => name === 'ucat_live_cast_presenter_assets' ? mockAssets(name, args) : mockProjection(name, args), storage: { from: () => ({ createSignedUrl: mockSign }) } }) }))
const sessionId = 'a5980000-0000-4000-8000-000000000022'
const fileId = 'a5980000-0000-4000-8000-000000000025'
const context = { params: Promise.resolve({ sessionId }) }
const request = () => new Request('http://localhost/cast/content?generation=1')

beforeEach(() => { mockActor = '00000000-0000-0000-0000-000000000010'; mockAllowed = true; mockProjection.mockReset(); mockAssets.mockReset().mockResolvedValue({ data: [], error: null }); mockSign.mockReset().mockResolvedValue({ data: { signedUrl: 'http://localhost/signed-projected-image' }, error: null }) })

it('DEV-598 returns only the linked cast image with rendered mathematics and a bounded URL', async () => {
  mockProjection.mockResolvedValue({ error: null, data: { stem: '', prompt: 'Find x', options: ['5'], stemRich: null, promptRich: { type: 'doc', content: [{ type: 'inlineMath', attrs: { latex: 'x+1' } }, { type: 'image', attrs: { fileId, src: 'https://example.com/old.png', alt: 'Line' } }] }, optionsRich: [null] } })
  mockAssets.mockResolvedValue({ data: [{ fileId, path: 'stem/projected.png' }], error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result.promptRich.content[0].attrs.pdfMathSrc).toMatch(/^data:image\/png;base64,/)
  expect(result.promptRich.content[1].attrs).toEqual({ fileId, src: 'http://localhost/signed-projected-image', alt: 'Line' })
  expect(mockSign).toHaveBeenCalledWith('stem/projected.png', 60)
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(mockProjection).toHaveBeenCalledWith('ucat_live_cast_presenter_projection', { p_actor_user_id: mockActor, p_session_id: sessionId, p_generation: 1 })
})

it('DEV-598 withholds prepared content when access is lost while rendering', async () => {
  mockProjection.mockResolvedValueOnce({ error: null, data: { stem: '', prompt: 'Find x', options: [], stemRich: null, promptRich: { type: 'doc', content: [{ type: 'inlineMath', attrs: { latex: 'x+1' } }] }, optionsRich: [] } })
  mockProjection.mockResolvedValueOnce({ data: null, error: { code: '42501' } })
  const response = await GET(request(), context)
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'Cast unavailable' })
})

it('DEV-598 withholds signed content when the canonical asset path changes', async () => {
  mockProjection.mockResolvedValue({ error: null, data: { stem: '', prompt: '', options: [], stemRich: null, promptRich: null, optionsRich: [] } })
  mockAssets.mockResolvedValueOnce({ data: [{ fileId, path: 'stem/first.png' }], error: null }).mockResolvedValueOnce({ data: [{ fileId, path: 'stem/changed.png' }], error: null })
  expect((await GET(request(), context)).status).toBe(409)
})

it('DEV-598 rejects caller-supplied image references before resolving assets', async () => {
  const response = await GET(new Request('http://localhost/cast/content?generation=1&path=unrelated.png'), context)
  expect(response.status).toBe(400)
  expect(mockAssets).not.toHaveBeenCalled()
  expect(mockSign).not.toHaveBeenCalled()
})

it('DEV-598 refuses non-tutors and denied projections', async () => {
  mockAllowed = false
  expect((await GET(request(), context)).status).toBe(403)
  expect(mockProjection).not.toHaveBeenCalled()
  mockAllowed = true
  mockProjection.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect((await GET(request(), context)).status).toBe(403)
})

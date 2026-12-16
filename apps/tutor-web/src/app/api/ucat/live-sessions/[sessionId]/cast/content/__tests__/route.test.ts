/** @jest-environment node */
import { GET } from '../route'

let mockActor = '00000000-0000-0000-0000-000000000010'
let mockAllowed = true
const mockProjection = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: mockActor } }, error: null }) }, rpc: async () => ({ data: mockAllowed, error: null }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockProjection }) }))
const sessionId = 'a5980000-0000-4000-8000-000000000022'
const context = { params: Promise.resolve({ sessionId }) }
const request = () => new Request('http://localhost/cast/content?generation=1')

beforeEach(() => { mockActor = '00000000-0000-0000-0000-000000000010'; mockAllowed = true; mockProjection.mockReset() })

it('DEV-598 returns the current authorized projection with rendered mathematics', async () => {
  mockProjection.mockResolvedValue({ error: null, data: { stem: '', prompt: 'Find x', options: ['5'], stemRich: null, promptRich: { type: 'doc', content: [{ type: 'inlineMath', attrs: { latex: 'x+1' } }, { type: 'image', attrs: { src: 'https://example.com/diagram.png', alt: 'Line' } }] }, optionsRich: [null] } })
  const response = await GET(request(), context)
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result.promptRich.content[0].attrs.pdfMathSrc).toMatch(/^data:image\/png;base64,/)
  expect(result.promptRich.content[1].attrs.alt).toBe('Line')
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

it('DEV-598 refuses non-tutors and denied projections', async () => {
  mockAllowed = false
  expect((await GET(request(), context)).status).toBe(403)
  expect(mockProjection).not.toHaveBeenCalled()
  mockAllowed = true
  mockProjection.mockResolvedValue({ data: null, error: { code: '42501' } })
  expect((await GET(request(), context)).status).toBe(403)
})

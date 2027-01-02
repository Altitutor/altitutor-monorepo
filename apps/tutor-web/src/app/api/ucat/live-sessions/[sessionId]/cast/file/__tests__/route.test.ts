/** @jest-environment node */
import { GET } from '../route'

const mockAsset = jest.fn()
const mockSign = jest.fn()
let mockTutor = true
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }) }, rpc: async () => ({ data: mockTutor, error: null }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: () => mockAsset(), storage: { from: () => ({ createSignedUrl: mockSign }) } }) }))
const sessionId = 'a5980000-0000-4000-8000-000000000081'
const asset = { fileId: 'a5980000-0000-4000-8000-000000000121', bucket: 'ucat-learning', path: 'fixture/passage.pdf' }
const context = { params: Promise.resolve({ sessionId }) }
const request = () => new Request('http://localhost/cast/file?generation=1')
beforeEach(() => { mockTutor = true; mockAsset.mockReset().mockResolvedValue({ data: asset, error: null }); mockSign.mockReset().mockResolvedValue({ data: { signedUrl: 'http://localhost/authorized-passage' }, error: null }) })

it('DEV-598 opens the current linked Lesson file with a short-lived redirect', async () => {
  const response = await GET(request(), context)
  expect(response.status).toBe(307)
  expect(response.headers.get('location')).toBe('http://localhost/authorized-passage')
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(mockSign).toHaveBeenCalledWith('fixture/passage.pdf', 60)
})

it('DEV-598 withholds a signed file if its linked asset changes while signing', async () => {
  mockAsset.mockResolvedValueOnce({ data: asset, error: null }).mockResolvedValueOnce({ data: { ...asset, fileId: 'a5980000-0000-4000-8000-000000000122', path: 'fixture/solution.pdf' }, error: null })
  const response = await GET(request(), context)
  expect(response.status).toBe(409)
  expect(response.headers.get('location')).toBeNull()
})

it('DEV-598 rejects a caller-supplied file or a tutor without access', async () => {
  expect((await GET(new Request('http://localhost/cast/file?generation=1&fileId=' + asset.fileId), context)).status).toBe(400)
  mockTutor = false
  expect((await GET(request(), context)).status).toBe(403)
})

/** @jest-environment node */
import { GET, POST } from '../route'

const rpc = jest.fn()
const getClaims = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: () => ({ auth: { getClaims } }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc }) }))

const sessionId = '50000000-0000-0000-0000-000000000005'
const actor = '00000000-0000-0000-0000-000000000010'
const resourceId = 'f2000000-0000-4000-8000-000000000001'

beforeEach(() => {
  getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: actor } }, error: null })
  rpc.mockReset().mockResolvedValue({ data: { items: [], hasMore: false }, error: null })
})

it('requests only the selected resource type and searched page', async () => {
  const response = await GET(new Request(`https://local.test/api/ucat/live-resources?kind=set&sessionId=${sessionId}&search=Reasoning&page=2`))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(rpc).toHaveBeenCalledTimes(1)
  expect(rpc).toHaveBeenCalledWith('ucat_live_resource_catalog_page', {
    p_actor_user_id: actor,
    p_session_id: sessionId,
    p_kind: 'set',
    p_search: 'Reasoning',
    p_offset: 25,
    p_limit: 25,
  })
})

it('resolves attached metadata without browsing the catalog', async () => {
  const resource = { kind: 'learning-module', id: resourceId }
  rpc.mockResolvedValue({ data: [{ ...resource, label: 'Sample' }], error: null })
  const response = await POST(new Request('https://local.test/api/ucat/live-resources', {
    method: 'POST', body: JSON.stringify({ sessionId, resources: [resource] }),
  }))
  await expect(response.json()).resolves.toEqual({ items: [{ ...resource, label: 'Sample' }] })
  expect(rpc).toHaveBeenCalledWith('ucat_live_resource_metadata', {
    p_actor_user_id: actor, p_session_id: sessionId, p_resources: [resource],
  })
})

it('does not invoke the catalog for an unknown resource type', async () => {
  const response = await GET(new Request('https://local.test/api/ucat/live-resources?kind=all'))
  expect(response.status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
})

it('uses a forbidden outcome for an unassigned tutor', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
  const response = await GET(new Request(`https://local.test/api/ucat/live-resources?kind=set&sessionId=${sessionId}`))
  expect(response.status).toBe(403)
})

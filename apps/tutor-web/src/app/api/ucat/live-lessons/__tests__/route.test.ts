/** @jest-environment node */
import { POST } from '../route'

const rpc = jest.fn()
const getClaims = jest.fn()
const requireTutor = jest.fn()
jest.mock('@/features/ucat/shared/server/guard', () => ({ requireUcatTutor: () => requireTutor() }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc }) }))

const questionId = '0030764c-33e3-c1d4-5cf9-cbd1cc399034'
const actorId = '10000000-0000-0000-0000-000000000001'
const body = { id: null, expected_revision: null, name: 'Decision making practice', resources: [{ resource_kind: 'question', resource_id: questionId }] }
const request = (value: object) => new Request('https://localhost/api/ucat/live-lessons', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })

beforeEach(() => {
  rpc.mockReset()
  getClaims.mockResolvedValue({ data: { claims: { sub: actorId } }, error: null })
  requireTutor.mockResolvedValue({ ok: true, userClient: { auth: { getClaims } } })
})

it('DEV-598 saves a Lesson containing the published picker question UUID', async () => {
  rpc.mockResolvedValue({ data: { id: 'a5980000-0000-4000-8000-000000000010' }, error: null })
  const response = await POST(request(body))
  expect(response.status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('ucat_live_save_lesson', { p_actor_user_id: actorId, p_lesson_id: null, p_expected_revision: null, p_name: 'Decision making practice', p_resources: body.resources })
})

it('DEV-598 still rejects invalid UUIDs and respects tutor authorization', async () => {
  const malformed = await POST(request({ ...body, resources: [{ resource_kind: 'question', resource_id: 'not-a-uuid' }] }))
  expect(malformed.status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
  const denied = await POST(request(body))
  expect(denied.status).toBe(403)
})

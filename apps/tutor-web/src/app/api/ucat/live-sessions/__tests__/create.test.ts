/** @jest-environment node */
import { GET, POST } from '../route'

const mockClaims = jest.fn()
const mockTutor = jest.fn()
const mockCreate = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockTutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: mockCreate }) }))

const body = { name: 'UCAT workshop', startAt: '2026-12-18T09:00:00.000Z', durationMinutes: 90 }
const request = (value: unknown) => new Request('https://localhost/api/ucat/live-sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
beforeEach(() => {
  jest.clearAllMocks()
  mockClaims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null })
  mockTutor.mockResolvedValue({ data: true, error: null })
  mockCreate.mockResolvedValue({ data: 'a5980000-0000-4000-8000-000000000020', error: null })
})
it('DEV-598 creates a standalone session for the authenticated tutor', async () => {
  const response = await POST(request(body))
  expect(response.status).toBe(201)
  expect(await response.json()).toEqual({ sessionId: 'a5980000-0000-4000-8000-000000000020' })
  expect(mockCreate).toHaveBeenCalledWith('ucat_live_create_prepared_online_session', {
    p_actor_user_id: '00000000-0000-0000-0000-000000000010',
    p_name: 'UCAT workshop',
    p_start_at: '2026-12-18T09:00:00.000Z',
    p_duration_minutes: 90,
    p_student_ids: [],
    p_attachments: [],
  })
})
it('DEV-598 rejects a student before the privileged create command', async () => {
  mockTutor.mockResolvedValue({ data: false, error: null })
  expect((await POST(request(body))).status).toBe(403)
  expect(mockCreate).not.toHaveBeenCalled()
})
it('DEV-598 rejects a duration outside the agreed range', async () => {
  expect((await POST(request({ ...body, durationMinutes: 181 }))).status).toBe(400)
  expect(mockCreate).not.toHaveBeenCalled()
})

it('sends the roster and ordered attachments in one create command', async () => {
  const studentIds = ['10000000-0000-0000-0000-000000000001']
  const attachments = [
    { lesson_id: 'a5980000-0000-4000-8000-000000000061' },
    { resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000062' },
  ]
  expect((await POST(request({ ...body, studentIds, attachments }))).status).toBe(201)
  expect(mockCreate).toHaveBeenCalledTimes(1)
  expect(mockCreate).toHaveBeenCalledWith(
    'ucat_live_create_prepared_online_session',
    expect.objectContaining({ p_student_ids: studentIds, p_attachments: attachments }),
  )
})

it('searches the setup roster only for an authenticated UCAT tutor', async () => {
  const search = new Request('https://localhost/api/ucat/live-sessions?search=%20Alice%20')
  mockTutor.mockResolvedValueOnce({ data: false, error: null })
  expect((await GET(search)).status).toBe(403)
  expect(mockCreate).not.toHaveBeenCalled()

  const candidates = [{ id: '10000000-0000-0000-0000-000000000001', name: 'Alice Student' }]
  mockCreate.mockResolvedValueOnce({ data: candidates, error: null })
  expect(await (await GET(search)).json()).toEqual({ editable: true, candidates })
  expect(mockCreate).toHaveBeenCalledWith('ucat_live_online_session_candidates', {
    p_actor_user_id: '00000000-0000-0000-0000-000000000010',
    p_search: 'Alice',
  })
})

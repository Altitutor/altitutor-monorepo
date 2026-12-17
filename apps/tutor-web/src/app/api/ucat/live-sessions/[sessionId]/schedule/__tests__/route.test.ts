/** @jest-environment node */
import { GET, PUT } from '../route'

const claims = jest.fn()
const tutor = jest.fn()
const rpc = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: claims }, rpc: tutor }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc }) }))
const sessionId = 'a5980000-0000-4000-8000-000000000055'
const params = { params: Promise.resolve({ sessionId }) }
const body = { name: 'UCAT workshop', startAt: '2026-12-18T03:30:00.000Z', durationMinutes: 90, expectedName: 'Practice', expectedStartAt: '2026-12-17T03:30:00.000Z', expectedEndAt: '2026-12-17T04:30:00.000Z' }
const request = (value: unknown) => new Request('https://localhost/api/ucat/live-sessions/schedule', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
beforeEach(() => { jest.clearAllMocks(); claims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null }); tutor.mockResolvedValue({ data: true, error: null }); rpc.mockResolvedValue({ data: null, error: null }) })
it('DEV-598 uses the verified tutor identity for an online schedule update', async () => {
  expect((await PUT(request(body), params)).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('ucat_live_update_session_schedule', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId, p_name: 'UCAT workshop', p_start_at: '2026-12-18T03:30:00.000Z', p_duration_minutes: 90, p_expected_name: 'Practice', p_expected_start_at: '2026-12-17T03:30:00.000Z', p_expected_end_at: '2026-12-17T04:30:00.000Z' })
})
it('DEV-598 accepts a stored timetable UUID without requiring RFC version bits', async () => {
  const timetableId = '50000000-0000-0000-0000-000000000005'
  expect((await GET(new Request('https://localhost'), { params: Promise.resolve({ sessionId: timetableId }) })).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('ucat_live_session_schedule', { p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: timetableId })
})
it('DEV-598 rejects a malformed timetable identifier before authorization', async () => {
  expect((await GET(new Request('https://localhost'), { params: Promise.resolve({ sessionId: 'not-a-uuid' }) })).status).toBe(400)
  expect(claims).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})
it('DEV-598 denies a non-tutor before reading or updating schedule', async () => {
  tutor.mockResolvedValue({ data: false, error: null })
  expect((await GET(new Request('https://localhost'), params)).status).toBe(403)
  expect((await PUT(request(body), params)).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
})
it('DEV-598 returns a conflict when the database rejects a started or changed schedule', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: 'PT409' } })
  expect((await PUT(request(body), params)).status).toBe(409)
})
it('DEV-598 rejects invalid duration and unrecognized fields', async () => {
  expect((await PUT(request({ ...body, durationMinutes: 181 }), params)).status).toBe(400)
  expect((await PUT(request({ ...body, actor: 'another tutor' }), params)).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
})

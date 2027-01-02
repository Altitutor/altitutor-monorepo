/** @jest-environment node */
import { GET, PUT } from '../route'

const mockClaims = jest.fn()
const mockUcATAccess = jest.fn()
const mockRpc = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({
  createClient: async () => ({ auth: { getClaims: mockClaims }, rpc: mockUcATAccess }),
}))
jest.mock('@/shared/lib/supabase/service-role', () => ({
  getServiceRoleClient: () => ({ rpc: mockRpc }),
}))

const actor = '00000000-0000-0000-0000-000000000010'
const sessionId = 'a6860000-0000-4000-8000-000000000010'
const studentId = '10000000-0000-0000-0000-000000000001'
const context = { params: Promise.resolve({ sessionId }) }
const endpoint = `https://localhost/api/ucat/live-sessions/${sessionId}/standalone-roster`
const roster = { expectedStudentIds: [], studentIds: [studentId] }
function update(body: unknown) {
  return new Request(endpoint, { method: 'PUT', body: JSON.stringify(body) })
}

beforeEach(() => {
  jest.resetAllMocks()
  mockClaims.mockResolvedValue({ data: { claims: { sub: actor } }, error: null })
  mockUcATAccess.mockResolvedValue({ data: true, error: null })
  mockRpc.mockResolvedValue({ data: { editable: true, candidates: [] }, error: null })
})

it('uses the verified tutor and requested session for roster search and save', async () => {
  expect((await GET(new Request(`${endpoint}?search=Alice`), context)).status).toBe(200)
  expect(mockUcATAccess).toHaveBeenCalledWith('is_ucat_tutor')
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_standalone_roster', {
    p_actor_user_id: actor,
    p_session_id: sessionId,
    p_search: 'Alice',
  })
  expect((await PUT(update(roster), context)).status).toBe(200)
  expect(mockRpc).toHaveBeenCalledWith('ucat_live_replace_standalone_roster', {
    p_actor_user_id: actor,
    p_session_id: sessionId,
    p_expected_student_ids: [],
    p_student_ids: [studentId],
  })
})

it('rejects actor overrides and calls without UCAT tutor access', async () => {
  expect((await PUT(update({ ...roster, actorUserId: studentId }), context)).status).toBe(400)
  mockUcATAccess.mockResolvedValue({ data: false, error: null })
  expect((await GET(new Request(endpoint), context)).status).toBe(403)
  expect(mockRpc).not.toHaveBeenCalled()
})

it('reports stale roster edits as a conflict', async () => {
  mockRpc.mockResolvedValue({ error: { code: 'PT409' } })
  expect((await PUT(update(roster), context)).status).toBe(409)
})

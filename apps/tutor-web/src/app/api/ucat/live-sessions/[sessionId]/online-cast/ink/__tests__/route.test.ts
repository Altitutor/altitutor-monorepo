/** @jest-environment node */
import { PUT } from '../route'

const claims = jest.fn()
const tutorCheck = jest.fn()
const databaseStandIn = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ auth: { getClaims: () => claims() }, rpc: (...args: unknown[]) => tutorCheck(...args) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ rpc: (...args: unknown[]) => databaseStandIn(...args) }) }))

const sessionId = 'a5980000-0000-4000-8000-000000000072'
const params = { params: Promise.resolve({ sessionId }) }
const ink = { blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', generation: 3, strokes: [{ region: 'prompt', tool: 'pen', colour: '#2563eb', points: [{ x: 0.2, y: 0.4 }] }] }
const request = (body: unknown) => new Request(`http://localhost/api/ucat/live-sessions/${sessionId}/online-cast/ink`, { method: 'PUT', body: JSON.stringify(body) })

beforeEach(() => {
  claims.mockReset(); tutorCheck.mockReset(); databaseStandIn.mockReset()
  claims.mockResolvedValue({ data: { claims: { sub: '00000000-0000-0000-0000-000000000010' } }, error: null })
  tutorCheck.mockResolvedValue({ data: true, error: null })
  databaseStandIn.mockResolvedValue({ error: null })
})

it('DEV-598 forwards bounded ink with the verified actor to the database boundary stand-in', async () => {
  const response = await PUT(request(ink), params)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(databaseStandIn).toHaveBeenCalledWith('ucat_online_cast_write_ink', {
    p_actor_user_id: '00000000-0000-0000-0000-000000000010', p_session_id: sessionId,
    p_block_id: ink.blockId, p_question_id: ink.questionId, p_generation: 3, p_strokes: ink.strokes,
  })
})

it('DEV-598 rejects client identities and answer or playback fields before the database stand-in', async () => {
  for (const extra of [{ actor: '10000000-0000-0000-0000-000000000001' }, { answer: 'Every clinician is trained.' }, { playback: { position: 10 } }]) {
    expect((await PUT(request({ ...ink, ...extra }), params)).status).toBe(400)
  }
  expect(databaseStandIn).not.toHaveBeenCalled()
})

it('DEV-598 forwards bounded opaque trainer IDs without trusting an option index', async () => {
  const strokes = [{ ...ink.strokes[0], region: 'option:kw1' }]
  expect((await PUT(request({ ...ink, strokes }), params)).status).toBe(200)
  expect(databaseStandIn.mock.calls[0][1].p_strokes).toEqual(strokes)
  expect((await PUT(request({ ...ink, strokes: [{ ...ink.strokes[0], region: 'option:' + 'é'.repeat(129) }] }), params)).status).toBe(400)
  expect((await PUT(request({ ...ink, strokes: [{ ...ink.strokes[0], region: 'option:' }] }), params)).status).toBe(400)
  expect(databaseStandIn).toHaveBeenCalledTimes(1)
})

it('DEV-598 rejects arbitrary ink styles before the database stand-in', async () => {
  expect((await PUT(request({ ...ink, strokes: [{ ...ink.strokes[0], colour: 'private text' }] }), params)).status).toBe(400)
  expect((await PUT(request({ ...ink, strokes: [{ ...ink.strokes[0], tool: 'unknown' }] }), params)).status).toBe(400)
  expect(databaseStandIn).not.toHaveBeenCalled()
})

it('DEV-598 rejects an oversized body and an unauthenticated caller without calling the database stand-in', async () => {
  expect((await PUT(request({ ...ink, padding: 'x'.repeat(262144) }), params)).status).toBe(400)
  claims.mockResolvedValueOnce({ data: null, error: null })
  expect((await PUT(request(ink), params)).status).toBe(401)
  expect(databaseStandIn).not.toHaveBeenCalled()
})

it('DEV-598 translates a stale generation or removed presenter denial from the database stand-in', async () => {
  databaseStandIn.mockResolvedValueOnce({ error: { code: 'PT409' } }).mockResolvedValueOnce({ error: { code: '42501' } })
  expect((await PUT(request(ink), params)).status).toBe(409)
  expect((await PUT(request(ink), params)).status).toBe(403)
})

/** @jest-environment node */
import { POST } from '../route'
import { NextRequest } from 'next/server'

const mockRpc = jest.fn()
const mockSession = jest.fn()
const mockInsert = jest.fn()
jest.mock('@/shared/lib/supabase/server-ssr', () => ({ createClient: async () => ({ rpc: mockRpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockSession }) }) }) }) }))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }), insert: mockInsert }) }) }))
jest.mock('@/lib/sentry/capture-api-error', () => ({ captureApiError: jest.fn() }))

const sessionId = '50000000-0000-0000-0000-000000000005'
const studentId = '10000000-0000-0000-0000-000000000005'
beforeEach(() => { jest.clearAllMocks(); mockRpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: '00000000-0000-0000-0000-000000000010', error: null }); mockInsert.mockReturnValue({ select: () => ({ single: async () => ({ data: { student_id: studentId }, error: null }) }) }) })
it('DEV-598 reserves UCAT session roster changes for AdminStaff', async () => {
  mockSession.mockResolvedValue({ data: { session_id: sessionId, subject_name: 'UCAT' }, error: null })
  const response = await POST(new NextRequest(`http://localhost/api/sessions/${sessionId}/students`, { method: 'POST', body: JSON.stringify({ studentId }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'Only AdminStaff can change a UCAT session roster' })
  expect(mockInsert).not.toHaveBeenCalled()
})
it('DEV-598 leaves the existing non-UCAT attendance path available', async () => {
  mockSession.mockResolvedValue({ data: { session_id: sessionId, subject_name: 'Mathematics' }, error: null })
  const response = await POST(new NextRequest(`http://localhost/api/sessions/${sessionId}/students`, { method: 'POST', body: JSON.stringify({ studentId }) }), { params: Promise.resolve({ sessionId }) })
  expect(response.status).toBe(201)
  expect(await response.json()).toEqual({ student_id: studentId })
})

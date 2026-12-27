/** @jest-environment node */
import { redirect } from 'next/navigation'
import { hasStartedUcatSession, isArchivedUcatSession } from '@/features/sessions/server/legacy-session'
import SessionRoute from '../page'

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => { throw new Error('not found') }),
  redirect: jest.fn(() => { throw new Error('redirect') }),
}))
jest.mock('@/features/sessions/server/legacy-session', () => ({
  hasStartedUcatSession: jest.fn(),
  isArchivedUcatSession: jest.fn(),
  sessionIdPattern: /^[\da-f-]{36}$/i,
}))
jest.mock('@/features/sessions/components/student-live-session', () => ({
  StudentLiveSession: () => null,
}))

const sessionId = 'a6860000-0000-4000-8000-000000000077'
const props = { params: Promise.resolve({ sessionId }) }

beforeEach(() => jest.clearAllMocks())

it('keeps the canonical room open for an archived session that was already started', async () => {
  jest.mocked(isArchivedUcatSession).mockResolvedValue(true)
  jest.mocked(hasStartedUcatSession).mockResolvedValue(true)
  expect((await SessionRoute(props)).props.sessionId).toBe(sessionId)
  expect(redirect).not.toHaveBeenCalled()
})

it('routes earlier self-paced sessions to their preserved history', async () => {
  jest.mocked(isArchivedUcatSession).mockResolvedValue(true)
  jest.mocked(hasStartedUcatSession).mockResolvedValue(false)
  await expect(SessionRoute(props)).rejects.toThrow('redirect')
  expect(redirect).toHaveBeenCalledWith(`/sessions/${sessionId}/history`)
})

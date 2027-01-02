/** @jest-environment node */
import { GET } from '../route'

const mockProvider = jest.fn()
const mockCleanup = jest.fn()
const mockEject = jest.fn()
const mockClient = jest.fn()
jest.mock('@altitutor/shared/interviews/server', () => ({ DailyInterviewProvider: function (key: string) { return mockProvider(key) } }))
jest.mock('@altitutor/shared/ucat/live-sessions/server', () => ({
  UcatCallCleanupDatabase: function (db: unknown) { return { db } },
  UcatCallEjectionDatabase: function (db: unknown) { return { db } },
  cleanupUcatCallRooms: (...args: unknown[]) => mockCleanup(...args),
  ejectRemovedUcatCallParticipants: (...args: unknown[]) => mockEject(...args),
}))
jest.mock('@/shared/lib/supabase/service-role', () => ({ getServiceRoleClient: () => mockClient() }))

const env = process.env
beforeEach(() => { process.env = { ...env, CRON_SECRET: 'fixture-cron', UCAT_DAILY_API_KEY: 'fixture-daily' }; jest.clearAllMocks() })
afterAll(() => { process.env = env })

it('DEV-598 rejects unauthenticated call maintenance before accessing the provider', async () => {
  const response = await GET(new Request('https://localhost/api/cron/ucat-live-call'))
  expect(response.status).toBe(401)
  expect(mockProvider).not.toHaveBeenCalled()
  expect(mockClient).not.toHaveBeenCalled()
})
it('DEV-598 reports failed cleanup without exposing participant identities', async () => {
  mockClient.mockReturnValue({})
  mockProvider.mockReturnValue({})
  mockCleanup.mockResolvedValue({ processed: 1, failures: ['private-room'] })
  mockEject.mockResolvedValue({ processed: 2, failures: [] })
  const response = await GET(new Request('https://localhost/api/cron/ucat-live-call', { headers: { authorization: 'Bearer fixture-cron' } }))
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ ejections: 2, rooms: 1, failed: 1 })
})

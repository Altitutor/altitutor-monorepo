/** @jest-environment node */
import { LiveTeachingRequestError, liveTeachingApi } from '../live-teaching'

const originalFetch = global.fetch
afterEach(() => { global.fetch = originalFetch })

it.each([401, 403, 409, 503])('DEV-598 retains HTTP %i for room-state authorization, even without a JSON body', async (status) => {
  global.fetch = jest.fn(async () => new Response('not json', { status }))
  await expect(liveTeachingApi.state('50000000-0000-0000-0000-000000000005')).rejects.toMatchObject({ status })
  await expect(liveTeachingApi.command('50000000-0000-0000-0000-000000000005', 'join')).rejects.toBeInstanceOf(LiveTeachingRequestError)
})

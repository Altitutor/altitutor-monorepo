/** @jest-environment jsdom */
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreateOnlineSession } from '../CreateOnlineSession'

const created = jest.fn()
const request = jest.fn()
beforeEach(() => {
  created.mockReset()
  request.mockReset()
  request.mockImplementation(async (url: string) => url === '/api/scheduling/preferences'
    ? { ok: true, json: async () => ({ calendarTimezone: 'Australia/Sydney', venueTimezone: 'Australia/Adelaide' }) }
    : { ok: true, json: async () => ({ sessionId: 'a5980000-0000-4000-8000-000000000010' }) })
  global.fetch = request
})
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><CreateOnlineSession onClose={() => undefined} onCreated={created} /></QueryClientProvider>)
}
async function enter(date: string, time: string) {
  await screen.findByText('Times are in Australia/Sydney.')
  fireEvent.change(screen.getByLabelText('Session name'), { target: { value: 'UCAT workshop' } })
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: date } })
  fireEvent.change(screen.getByLabelText('Time'), { target: { value: time } })
}

it('DEV-598 creates in the saved calendar zone rather than the browser zone', async () => {
  open()
  await enter('2026-12-18', '09:00')
  expect(screen.getByLabelText('Duration in minutes')).toHaveValue(60)
  fireEvent.click(screen.getByRole('button', { name: 'Create session' }))
  await waitFor(() => expect(created).toHaveBeenCalledWith('a5980000-0000-4000-8000-000000000010'))
  const call = request.mock.calls.find(([url]) => url === '/api/ucat/live-sessions')
  expect(JSON.parse(call[1].body)).toEqual({ name: 'UCAT workshop', startAt: '2026-12-17T22:00:00.000Z', durationMinutes: 60 })
})

it('DEV-598 rejects a missing wall time and lets the tutor choose a repeated time', async () => {
  open()
  await enter('2027-10-03', '02:30')
  expect(screen.getByText('Choose a time that exists in this timezone.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Create session' }))
  expect(request.mock.calls.filter(([url]) => url === '/api/ucat/live-sessions')).toHaveLength(0)
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-04-04' } })
  const options = screen.getByLabelText('Choose a UTC offset')
  expect(screen.getByText('Choose which occurrence of this time to use.')).toBeInTheDocument()
  fireEvent.click(within(options).getByRole('button', { name: 'UTC+10:00' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create session' }))
  await waitFor(() => expect(created).toHaveBeenCalled())
  const call = request.mock.calls.find(([url]) => url === '/api/ucat/live-sessions')
  expect(JSON.parse(call[1].body).startAt).toBe('2027-04-03T16:30:00.000Z')
})

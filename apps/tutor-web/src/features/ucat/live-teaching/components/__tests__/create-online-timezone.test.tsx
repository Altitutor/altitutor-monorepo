/** @jest-environment jsdom */
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreateOnlineSession } from '../CreateOnlineSession'

const student = { id: '10000000-0000-0000-0000-000000000001', name: 'Alice Student' }

jest.mock('../LiveResourcePicker', () => ({
  useLiveResourceOptions: () => ({ options: [] }),
  LiveResourcePicker: ({ onAdd }: {
    onAdd: (placement: { lesson_id: string } | { resource_kind: string; resource_id: string }, label: string) => void
  }) => <>
    <button type="button" onClick={() => onAdd({ lesson_id: 'a5980000-0000-4000-8000-000000000061' }, 'QR lesson')}>Add QR lesson</button>
    <button type="button" onClick={() => onAdd({ resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000062' }, 'QR practice')}>Add QR practice</button>
  </>,
}))
jest.mock('../PreparationPanels', () => ({
  PreparationPanels: ({ primary, secondary }: { primary: React.ReactNode; secondary: React.ReactNode }) => <>{primary}{secondary}</>,
}))

const created = jest.fn()
const request = jest.fn()
beforeAll(() => {
  global.ResizeObserver = jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  }))
  HTMLElement.prototype.scrollIntoView = jest.fn()
})
beforeEach(() => {
  created.mockReset()
  request.mockReset()
  request.mockImplementation(async (url: string) => url === '/api/scheduling/preferences'
    ? { ok: true, json: async () => ({ calendarTimezone: 'Australia/Sydney', venueTimezone: 'Australia/Adelaide' }) }
    : url.startsWith('/api/ucat/live-sessions?search=')
      ? { ok: true, json: async () => ({ editable: true, candidates: [student] }) }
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
  expect(JSON.parse(call[1].body)).toEqual({ name: 'UCAT workshop', startAt: '2026-12-17T22:00:00.000Z', durationMinutes: 60, studentIds: [], attachments: [] })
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

it('sets the roster and reorders teaching content before creating the session from the Content tab', async () => {
  open()
  await enter('2027-01-18', '09:00')
  fireEvent.click(screen.getByRole('combobox', { name: 'Add student' }))
  fireEvent.change(await screen.findByPlaceholderText('Search UCAT students by name'), { target: { value: 'Alice' } })
  fireEvent.click(await screen.findByRole('option', { name: 'Alice Student' }))
  expect(screen.getByRole('button', { name: 'Remove Alice Student' })).toBeInTheDocument()

  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Content' }), { button: 0, ctrlKey: false })
  fireEvent.click(screen.getByRole('button', { name: 'Add QR lesson' }))
  fireEvent.click(screen.getByRole('button', { name: 'Add QR practice' }))
  fireEvent.click(screen.getByRole('button', { name: 'Move up' }))

  expect(request.mock.calls.filter(([url]) => url === '/api/ucat/live-sessions')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'Create session' }))
  await waitFor(() => expect(created).toHaveBeenCalled())
  const call = request.mock.calls.find(([url]) => url === '/api/ucat/live-sessions')
  expect(JSON.parse(call[1].body)).toMatchObject({
    studentIds: [student.id],
    attachments: [
      { resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000062' },
      { lesson_id: 'a5980000-0000-4000-8000-000000000061' },
    ],
  })
})

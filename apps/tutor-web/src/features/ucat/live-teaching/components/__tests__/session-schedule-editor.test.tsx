/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LiveSessionScheduleEditor } from '../LiveSessionScheduleEditor'

jest.mock('@altitutor/ui', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props}>{children}</button>,
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  useScheduleClock: () => ({ instant: '2026-12-18T03:30:00.000Z', timezone: 'Australia/Adelaide', timezones: { ready: true }, wall: { date: '2026-12-18', time: '14:00' }, candidates: ['2026-12-18T03:30:00.000Z'], updateWall: jest.fn() }),
}))
const id = 'a5980000-0000-4000-8000-000000000055'
const schedule = { name: 'Practice', start_at: '2026-12-18T03:30:00.000Z', end_at: '2026-12-18T04:30:00.000Z', editable: true }
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><LiveSessionScheduleEditor sessionId={id} /></QueryClientProvider>)
}
const reply = (value: unknown) => ({ ok: true, json: async () => value }) as Response
afterEach(() => { jest.restoreAllMocks() })
it('DEV-598 saves an online schedule separately and cancels unsaved changes', async () => {
  const fetcher = jest.fn(async (_url: string | URL | Request, init?: RequestInit) => reply(init?.method === 'PUT' ? {} : { schedule }))
  global.fetch = fetcher
  setup()
  fireEvent.click(await screen.findByRole('button', { name: 'Edit online schedule' }))
  fireEvent.change(screen.getByLabelText('Session name'), { target: { value: 'Discard this' } })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel schedule edit' }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit online schedule' }))
  expect(screen.getByLabelText('Session name')).toHaveValue('Practice')
  fireEvent.change(screen.getByLabelText('Session name'), { target: { value: 'Workshop' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/ucat/live-sessions/${id}/schedule`, expect.objectContaining({ method: 'PUT', body: JSON.stringify({ name: 'Workshop', startAt: '2026-12-18T03:30:00.000Z', durationMinutes: 60, expectedName: 'Practice', expectedStartAt: '2026-12-18T03:30:00.000Z', expectedEndAt: '2026-12-18T04:30:00.000Z' }) })))
})
it('DEV-598 keeps started and in-person schedules read-only', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({ schedule: { ...schedule, editable: false } }))
  setup()
  expect(await screen.findByText('The schedule is read-only for this session.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Edit online schedule' })).not.toBeInTheDocument()
})

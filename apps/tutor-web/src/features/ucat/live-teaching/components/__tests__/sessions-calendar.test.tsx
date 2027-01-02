/** @jest-environment jsdom */
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { LiveSessionsPage } from '../LiveSessionsPage'

const push = jest.fn()
const session = { session_id: 'a5980000-0000-4000-8000-000000000008', subject_name: 'UCAT', calendar_tombstone_until: null, long_name: 'UCAT workshop', short_name: null, start_at: '2026-12-16T10:00:00.000Z', end_at: '2026-12-16T11:00:00.000Z', session_status: 'ACTIVE' }
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSessions: () => ({ data: [session], isLoading: false, isError: false, refetch: jest.fn() }) }))
jest.mock('../../hooks/useLiveTeaching', () => ({ useLiveSessionStates: () => ({ data: [], isLoading: false, isError: false }) }))
jest.mock('../LiveResourcePicker', () => ({ LiveResourcePicker: () => null, useLiveResourceOptions: () => ({ options: [], loading: false }) }))
jest.mock('../LiveSessionPreparation', () => ({ LiveSessionPreparation: () => null }))
jest.mock('../CreateOnlineSession', () => ({ CreateOnlineSession: () => null }))
jest.mock('@altitutor/ui', () => ({ ...jest.requireActual('@altitutor/ui'), useCalendarTimezones: () => ({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, venueTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }))

beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date('2026-12-16T10:30:00.000Z')) })
afterEach(() => { jest.useRealTimers() })

it('DEV-598 opens the table session from the calendar', async () => {
  render(<LiveSessionsPage />)
  expect(screen.getByText('UCAT workshop')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Display options' }))
  fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  const event = await screen.findByRole('button', { name: 'View UCAT workshop' })
  fireEvent.click(event)
  const dialog = screen.getByRole('dialog')
  fireEvent.keyDown(within(dialog).getByRole('button', { name: 'Row actions' }), { key: 'ArrowDown' })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Enter session' }))
  expect(push).toHaveBeenCalledWith('/ucat/sessions/a5980000-0000-4000-8000-000000000008')
})

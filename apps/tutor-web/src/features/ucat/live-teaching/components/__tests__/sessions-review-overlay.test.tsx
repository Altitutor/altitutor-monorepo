/** @jest-environment jsdom */
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LiveSessionsPage } from '../LiveSessionsPage'

const push = jest.fn()
const sessionId = 'a5980000-0000-4000-8000-000000000008'
const blockId = 'a5980000-0000-4000-8000-000000000009'
const session = { session_id: sessionId, subject_name: 'UCAT', calendar_tombstone_until: null, long_name: 'UCAT workshop', short_name: null, start_at: '2026-12-16T10:00:00.000Z', end_at: '2026-12-16T11:00:00.000Z', session_status: 'ACTIVE' }
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSessions: () => ({ data: [session], isLoading: false, isError: false, refetch: jest.fn() }) }))
jest.mock('../../hooks/useLiveTeaching', () => ({
  useLiveSessionStates: () => ({ data: [{ session_id: sessionId, ended_at: '2026-12-16T11:00:00.000Z' }], isLoading: false, isError: false }),
  useLiveBlocks: () => ({ data: [{ id: blockId, position: 0, resource_kind: 'set', resource_id: 'a5980000-0000-4000-8000-000000000010', visited_at: '2026-12-16T10:15:00.000Z' }], isPending: false, isError: false }),
  useLiveSessionReview: () => ({ data: [{ block_id: blockId, student_id: '10000000-0000-0000-0000-000000000001', student_first_name: 'Alice', student_last_name: 'Williams', position: 0, label: 'Decision making', resource_kind: 'set', completed: true, score: 4, total: 5 }], isPending: false, isError: false }),
}))
jest.mock('../LiveResourcePicker', () => ({ LiveResourcePicker: () => null, useLiveResourceOptions: () => ({ options: [], loading: false }) }))
jest.mock('../LiveSessionPreparation', () => ({ LiveSessionPreparation: () => null }))
jest.mock('../CreateOnlineSession', () => ({ CreateOnlineSession: () => null }))
jest.mock('@altitutor/ui', () => ({ ...jest.requireActual('@altitutor/ui'), useCalendarTimezones: () => ({ timezone: 'Australia/Adelaide', venueTimezone: 'Australia/Adelaide' }) }))

it('DEV-598 opens ended-session review over the Sessions list and returns to it on close', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><LiveSessionsPage /></QueryClientProvider>)
  const row = screen.getByText('UCAT workshop').closest('tr')!
  fireEvent.keyDown(within(row).getByRole('button', { name: 'Row actions' }), { key: 'ArrowDown' })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Review session' }))
  const dialog = screen.getByRole('dialog', { name: 'Session review' })
  expect(within(dialog).getByText('Alice Williams')).toBeInTheDocument()
  expect(within(dialog).getByText(/4 \/ 5 points/)).toBeInTheDocument()
  expect(push).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog', { name: 'Session review' })).toBeNull()
  expect(screen.getByText('UCAT workshop')).toBeInTheDocument()
})

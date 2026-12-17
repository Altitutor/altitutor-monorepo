/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { LiveSessionEditorContext } from '../LiveSessionEditorContext'
import { useSessionWithDetails } from '@/features/sessions/hooks/useSessionsQuery'

jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({ useSessionWithDetails: jest.fn() }))
jest.mock('@altitutor/ui', () => ({ useCalendarTimezones: () => ({ timezone: 'Australia/Adelaide' }), CalendarEventTimes: ({ start, end }: { start: string; end: string }) => <span>{start} – {end}</span> }))
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('DEV-598 displays the existing schedule and read-only roster in the session editor', async () => {
  jest.mocked(useSessionWithDetails).mockReturnValue({ isLoading: false, isError: false, data: { long_name: 'UCAT practice', short_name: 'UCAT', start_at: '2026-12-18T03:30:00Z', end_at: '2026-12-18T04:30:00Z', students: [{ id: 'student-1', first_name: 'Alex', last_name: 'Nguyen' }] } } as unknown as ReturnType<typeof useSessionWithDetails>)
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    await act(async () => root.render(<LiveSessionEditorContext sessionId="50000000-0000-0000-0000-000000000001" />))
    expect(container.textContent).toContain('UCAT practice')
    expect(container.textContent).toContain('2026-12-18T03:30:00Z')
    expect(container.textContent).toContain('60 minutes')
    expect(container.textContent).toContain('Alex Nguyen')
    expect(container.querySelector('input,button,select')).toBeNull()
  } finally { await act(async () => root.unmount()); container.remove() }
})

'use client'

import { CalendarEventTimes, useCalendarTimezones } from '@altitutor/ui'
import { useSessionWithDetails } from '@/features/sessions/hooks/useSessionsQuery'
import { parseSessionStudentList } from '@/features/sessions/utils/parseSessionDetailJson'
import { LiveSessionRoster, RosterStudents } from './LiveSessionRoster'

export function LiveSessionEditorContext({ sessionId }: { sessionId: string }) {
  const details = useSessionWithDetails(sessionId)
  const timezones = useCalendarTimezones()
  if (details.isLoading) return <p role="status">Loading session details…</p>
  if (details.isError || !details.data) return <p role="alert">Could not load session details.</p>
  const session = details.data
  const students = parseSessionStudentList(session.students)
    .filter((student) => student.id)
    .map((student) => ({ id: student.id, name: `${student.first_name} ${student.last_name}`.trim() }))
  const start = session.start_at
  const end = session.end_at
  const minutes = start && end ? (Date.parse(end) - Date.parse(start)) / 60_000 : null
  return <section aria-label="Session details" className="space-y-3 border-b pb-4">
    <h3 className="font-semibold">Session details</h3>
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      <div><dt className="text-muted-foreground">Session name</dt><dd>{session.long_name ?? session.short_name ?? 'UCAT session'}</dd></div>
      <div><dt className="text-muted-foreground">Schedule</dt><dd>{start && end ? <CalendarEventTimes start={start} end={end} timezones={timezones} showDate /> : 'Not scheduled'}</dd></div>
      <div><dt className="text-muted-foreground">Duration</dt><dd>{minutes !== null && Number.isFinite(minutes) && minutes >= 0 ? `${minutes} minutes` : 'Unavailable'}</dd></div>
    </dl>
    {session.class_id === null
      ? <LiveSessionRoster key={sessionId} sessionId={sessionId} students={students} />
      : <RosterStudents students={students} />}
  </section>
}

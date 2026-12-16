'use client'

import { useMemo, useState } from 'react'
import { Button, CalendarEventTimes, ListToolbar, Popover, PopoverContent, PopoverTrigger, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TimedCalendar, useCalendarTimezones } from '@altitutor/ui'
import { schedulingDateKey } from '@altitutor/shared'
import { addDays, parseISO, startOfWeek } from 'date-fns'
import { ChevronLeft, ChevronRight, DoorOpen, Pencil } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useSessions } from '@/features/sessions/hooks/useSessionsQuery'
import type { sessionsApi } from '@/features/sessions/api/sessions'
import { UcatPageHeader, UcatPageSkeleton } from '@/features/ucat/shared/components'
import { UcatDialogShell } from '@/features/ucat/shared/dialog-shell'
import { UcatRowActions } from '@/features/ucat/shared/row-actions'
import { tutorTableBodyRow, tutorTableHeaderRow, tutorTableShell, tutorToolbarProps } from '@/shared/lib/tutor-visual'
import { LiveSessionPreparation } from './LiveSessionPreparation'
import { LiveResourcePicker, useLiveResourceOptions } from './LiveResourcePicker'
import type { LiveResourceKind } from '../api/live-teaching'
import { useLiveSessionStates } from '../hooks/useLiveTeaching'
import { CreateOnlineSession } from './CreateOnlineSession'

export function LiveSessionsPage() {
  const router = useRouter()
  const sessions = useSessions()
  const liveStates = useLiveSessionStates()
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'table' | 'calendar'>('table')
  const [dayCount, setDayCount] = useState<1 | 3 | 7>(7)
  const [visibleColumns, setVisibleColumns] = useState(['session', 'when', 'status'])
  const [editing, setEditing] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const rows = useMemo(() => (sessions.data ?? []).filter((session): session is Session => session.subject_name === 'UCAT' && !!session.session_id && !session.calendar_tombstone_until)
    .filter((session) => [session.long_name, session.short_name, session.start_at].some((value) => value?.toLowerCase().includes(search.toLowerCase().trim())))
    .sort((a, b) => (a.start_at ?? '').localeCompare(b.start_at ?? '')), [search, sessions.data])
  const status = (session: Session) => session.session_status !== 'ACTIVE' ? (session.session_status ?? 'Unknown') : liveStates.isLoading ? 'Loading…' : liveStates.isError ? 'Unavailable' : liveStates.data?.find((state) => state.session_id === session.session_id)?.ended_at ? 'Ended' : liveStates.data?.some((state) => state.session_id === session.session_id) ? 'Live' : 'Scheduled'
  const actions = (session: Session) => [{ label: 'Edit session', icon: <Pencil className="h-4 w-4" />, onClick: () => setEditing(session.session_id) }, ...(session.session_status === 'ACTIVE' ? [{ label: status(session) === 'Ended' ? 'Review session' : status(session) === 'Live' ? 'Rejoin' : 'Enter session', icon: <DoorOpen className="h-4 w-4" />, onClick: () => router.push(`/ucat/sessions/${session.session_id}`) }] : [])]
  if (sessions.isLoading) return <UcatPageSkeleton rows={8} />
  return <div className="space-y-6 py-8 md:py-10">
    <UcatPageHeader title="UCAT Sessions" description="Prepare your UCAT sessions" backHref="/ucat" breadcrumbs={[{ label: 'UCAT', href: '/ucat' }, { label: 'Sessions' }]} actions={<Button onClick={() => setCreating(true)}>New online session</Button>} />
    <ListToolbar search={search} onSearchChange={setSearch} searchPlaceholder="Search sessions" columnDefinitions={[{ key: 'session', label: 'Session', visibleByDefault: true }, { key: 'when', label: 'When', visibleByDefault: true }, { key: 'status', label: 'Status', visibleByDefault: true }]} visibleColumns={visibleColumns} onVisibleColumnsChange={setVisibleColumns} view={{ value: view, options: [{ value: 'table', label: 'Table' }, { value: 'calendar', label: 'Calendar' }], onChange: (next) => { if (next === 'table' || next === 'calendar') setView(next) } }} viewContent={view === 'calendar' ? <label className="flex items-center justify-between gap-3 p-3 text-sm">Calendar range<select aria-label="Calendar range" className="rounded-md border bg-background px-2 py-1" value={dayCount} onChange={(event) => setDayCount(Number(event.target.value) as 1 | 3 | 7)}><option value={1}>One day</option><option value={3}>Three days</option><option value={7}>One week</option></select></label> : undefined} {...tutorToolbarProps} />
    {sessions.isError ? <p role="alert">Could not load sessions.</p> : view === 'calendar' ? <SessionsCalendar rows={rows} dayCount={dayCount} actions={actions} status={status} /> : <div className={tutorTableShell}><Table><TableHeader><TableRow className={tutorTableHeaderRow}>{visibleColumns.includes('session') ? <TableHead>Session</TableHead> : null}{visibleColumns.includes('when') ? <TableHead>When</TableHead> : null}{visibleColumns.includes('status') ? <TableHead>Status</TableHead> : null}<TableHead className="w-16" /></TableRow></TableHeader><TableBody>
      {rows.map((session) => <TableRow key={session.session_id} data-session-id={session.session_id} className={tutorTableBodyRow}>{visibleColumns.includes('session') ? <TableCell>{session.long_name ?? session.short_name ?? 'UCAT session'}</TableCell> : null}{visibleColumns.includes('when') ? <TableCell>{session.start_at ? new Date(session.start_at).toLocaleString() : 'Not scheduled'}</TableCell> : null}{visibleColumns.includes('status') ? <TableCell>{status(session)}</TableCell> : null}<TableCell><UcatRowActions actions={actions(session)} /></TableCell></TableRow>)}
      {rows.length === 0 ? <TableRow><TableCell colSpan={visibleColumns.length + 1} className="py-8 text-center text-muted-foreground">No UCAT sessions found.</TableCell></TableRow> : null}
    </TableBody></Table></div>}
    {creating ? <CreateOnlineSession onClose={() => { setCreating(false); void sessions.refetch() }} onCreated={(id) => { setCreating(false); void sessions.refetch(); setEditing(id) }} /> : null}
    {editing ? <SessionEditor sessionId={editing} onClose={() => setEditing(null)} /> : null}
  </div>
}


type Session = Awaited<ReturnType<typeof sessionsApi.getAllSessions>>[number] & { session_id: string }
type SessionActions = React.ComponentProps<typeof UcatRowActions>['actions']

function SessionsCalendar({ rows, dayCount, actions, status }: { rows: Session[]; dayCount: 1 | 3 | 7; actions: (session: Session) => SessionActions; status: (session: Session) => string }) {
  const timezones = useCalendarTimezones()
  const [selection, setSelection] = useState<Date | null>(null)
  const anchor = selection ?? parseISO(schedulingDateKey(new Date(), timezones.timezone))
  const first = dayCount === 7 ? startOfWeek(anchor, { weekStartsOn: 1 }) : anchor
  const days = Array.from({ length: dayCount }, (_, index) => addDays(first, index))
  const events = rows.flatMap((session) => {
    const start = session.start_at && Date.parse(session.start_at)
    if (!start || !Number.isFinite(start)) return []
    const end = session.end_at && Date.parse(session.end_at)
    return [{ id: session.session_id, startAt: session.start_at!, endAt: new Date(end && end > start ? end : start + 60 * 60_000).toISOString(), value: session }]
  })
  const unscheduled = rows.filter((session) => !session.start_at || !Number.isFinite(Date.parse(session.start_at)))
  return <div className="space-y-4">
    <div className="flex items-center justify-end gap-2">
      <Button variant="outline" onClick={() => setSelection(addDays(anchor, -dayCount))} aria-label="Previous period"><ChevronLeft className="h-4 w-4" /></Button>
      <Button variant="outline" onClick={() => setSelection(null)}>Today</Button>
      <Button variant="outline" onClick={() => setSelection(addDays(anchor, dayCount))} aria-label="Next period"><ChevronRight className="h-4 w-4" /></Button>
    </div>
    <div className="overflow-hidden rounded-xl border"><TimedCalendar dates={days} timezone={timezones.timezone} events={events} renderEvent={(session) => <Popover><PopoverTrigger asChild><button type="button" data-session-id={session.session_id} className="h-full w-full overflow-hidden rounded-lg border bg-card px-1.5 text-left text-xs font-medium shadow-sm" aria-label={`View ${session.long_name ?? session.short_name ?? 'UCAT session'}`}>{session.long_name ?? session.short_name ?? 'UCAT session'}</button></PopoverTrigger><PopoverContent side="right" className="z-[100] w-80 max-w-[calc(100vw-24px)] space-y-3"><h3 className="text-sm font-semibold">{session.long_name ?? session.short_name ?? 'UCAT session'}</h3><p className="text-sm text-muted-foreground">{status(session)}</p>{session.start_at && <CalendarEventTimes start={session.start_at} end={events.find((event) => event.id === session.session_id)!.endAt} timezones={timezones} showDate />}<UcatRowActions actions={actions(session)} /></PopoverContent></Popover>} /></div>
    {unscheduled.length > 0 && <section className="space-y-2"><h2 className="text-sm font-semibold">Not on the calendar</h2><div className="divide-y rounded-xl border">{unscheduled.map((session) => <div key={session.session_id} data-session-id={session.session_id} className="flex items-center justify-between gap-3 px-4 py-3"><p className="font-medium">{session.long_name ?? session.short_name ?? 'UCAT session'}</p><UcatRowActions actions={actions(session)} /></div>)}</div></section>}
  </div>
}

function SessionEditor({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const catalog = useLiveResourceOptions(sessionId)
  const resourceLabel = (kind: LiveResourceKind, id: string) => {
    const direct = catalog.options.find((item) => 'resource_kind' in item.placement && item.placement.resource_kind === kind && item.id === id)?.label
    if (direct) return direct
    for (const lesson of catalog.options) {
      const index = lesson.resources?.findIndex((resource) => resource.resource_kind === kind && resource.resource_id === id) ?? -1
      if (index >= 0) return lesson.children[index]
    }
    return `${kind} resource`
  }
  return <UcatDialogShell open onClose={onClose} title="Edit session" subtitle="Arrange the content for this session" hideCancel defaultExpanded>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-6">
      {catalog.loading ? <p role="status">Loading resources…</p> : <LiveSessionPreparation sessionId={sessionId} resourceLabel={resourceLabel} picker={(add) => <LiveResourcePicker catalog={catalog} onAdd={add} />} onClose={onClose} />}
    </div>
  </UcatDialogShell>
}

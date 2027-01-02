'use client'

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { schedulingUtcOffset } from '@altitutor/shared/scheduling-instants'
import { Button, Input, useScheduleClock } from '@altitutor/ui'

type Schedule = { name: string | null; start_at: string | null; end_at: string | null; editable: boolean }
async function getSchedule(sessionId: string): Promise<Schedule> {
  const response = await fetch(`/api/ucat/live-sessions/${sessionId}/schedule`, { cache: 'no-store' })
  if (!response.ok) throw new Error('Could not check schedule access')
  return (await response.json() as { schedule: Schedule }).schedule
}
export function LiveSessionScheduleEditor({ sessionId }: { sessionId: string }) {
  const query = useQuery({ queryKey: ['ucat', 'live-session', sessionId, 'schedule'], queryFn: () => getSchedule(sessionId), retry: false })
  if (query.isLoading) return <p role="status" className="text-sm">Checking schedule access…</p>
  if (query.isError || !query.data) return <p role="alert" className="text-sm">Could not check schedule access.</p>
  if (!query.data.editable) return <p className="text-sm text-muted-foreground">The schedule is read-only for this session.</p>
  return <ScheduleDraft key={`${query.data.name}-${query.data.start_at}-${query.data.end_at}`} sessionId={sessionId} initial={query.data} />
}
function ScheduleDraft({ sessionId, initial }: { sessionId: string; initial: Schedule }) {
  const [open, setOpen] = useState(false)
  if (!open) return <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>Edit online schedule</Button>
  return <ScheduleForm sessionId={sessionId} initial={initial} onClose={() => setOpen(false)} />
}
function ScheduleForm({ sessionId, initial, onClose }: { sessionId: string; initial: Schedule; onClose: () => void }) {
  const [name, setName] = useState(initial.name ?? '')
  const initialMinutes = initial.start_at && initial.end_at ? (Date.parse(initial.end_at) - Date.parse(initial.start_at)) / 60_000 : 60
  const [duration, setDuration] = useState(String(initialMinutes))
  const clock = useScheduleClock(initial.start_at)
  const queryClient = useQueryClient()
  const save = useMutation({ retry: false, mutationFn: async () => {
    const response = await fetch(`/api/ucat/live-sessions/${sessionId}/schedule`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), startAt: clock.instant, durationMinutes: Number(duration), expectedName: initial.name, expectedStartAt: initial.start_at, expectedEndAt: initial.end_at }) })
    if (!response.ok) { const result: unknown = await response.json().catch(() => null); throw new Error(result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' ? result.error : 'Could not save schedule') }
  }, onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ['ucat', 'live-session', sessionId, 'schedule'] }), queryClient.invalidateQueries({ queryKey: ['sessions'] })]); onClose() } })
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (clock.instant && clock.timezones.ready && name.trim() && Number.isInteger(Number(duration)) && Number(duration) >= 15 && Number(duration) <= 180) save.mutate() }
  return <form onSubmit={submit} className="space-y-3 rounded-md border p-3">
    <p className="text-sm text-muted-foreground">Schedule changes save separately from session content.</p>
    <label className="block text-sm">Session name<Input value={name} onChange={(event) => setName(event.target.value)} maxLength={150} required /></label>
    {!clock.timezones.ready ? clock.timezones.isError ? <div role="alert" className="space-y-2 text-sm"><p>Unable to load the scheduling timezone.</p><Button type="button" size="sm" variant="outline" onClick={() => void clock.timezones.retry()}>Retry</Button></div> : <p role="status">Loading scheduling timezone…</p> : <p className="text-sm">Times are in {clock.timezone.replaceAll('_', ' ')}.</p>}
    <div className="grid gap-3 sm:grid-cols-3"><label className="text-sm">Date<Input type="date" value={clock.wall.date} onChange={(event) => clock.updateWall({ date: event.target.value })} required /></label><label className="text-sm">Start time<Input type="time" value={clock.wall.time} onChange={(event) => clock.updateWall({ time: event.target.value })} required /></label><label className="text-sm">Duration in minutes<Input type="number" min={15} max={180} value={duration} onChange={(event) => setDuration(event.target.value)} required /></label></div>
    {clock.candidates.length === 2 ? <div aria-label="Choose a UTC offset">{clock.candidates.map((value) => <Button key={value} type="button" variant="outline" size="sm" aria-pressed={clock.instant === value} onClick={() => clock.selectInstant(value)}>UTC{schedulingUtcOffset(value, clock.timezone)}</Button>)}</div> : null}
    {clock.timezones.ready && !clock.instant ? <p role="status" className="text-sm text-destructive">Choose a valid time and occurrence.</p> : null}
    {save.error ? <p role="alert" className="text-sm text-destructive">{save.error.message}</p> : null}
    <div className="flex gap-2"><Button type="submit" size="sm" disabled={save.isPending || !clock.timezones.ready || !clock.instant}>Save schedule</Button><Button type="button" size="sm" variant="outline" disabled={save.isPending} onClick={onClose}>Cancel schedule edit</Button></div>
  </form>
}

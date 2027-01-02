'use client'

import { useId, useRef, useState, type FormEvent } from 'react'
import { schedulingUtcOffset } from '@altitutor/shared/scheduling-instants'
import { Button, Input, Tabs, TabsContent, TabsList, TabsTrigger, useScheduleClock } from '@altitutor/ui'
import { UcatDialogShell } from '@/features/ucat/shared/dialog-shell'
import { tutorBtnOutline, tutorBtnPrimary } from '@/shared/lib/tutor-visual'
import { SessionPreparationWorkspace, type DraftAttachment } from './LiveSessionPreparation'
import { RosterStudentPicker, type RosterStudent } from './LiveSessionRoster'

export function CreateOnlineSession({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const formId = useId()
  const [tab, setTab] = useState('details')
  const [students, setStudents] = useState<RosterStudent[]>([])
  const [draft, setDraft] = useState<DraftAttachment[]>([])
  const [name, setName] = useState('')
  const clock = useScheduleClock(null)
  const [duration, setDuration] = useState('60')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const submitting = useRef(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting.current || uncertain) return
    const start = clock.instant
    const minutes = Number(duration)
    if (!name.trim() || !start || !Number.isInteger(minutes) || minutes < 15 || minutes > 180) {
      setTab('details')
      setError('Enter a name, date, time and duration from 15 to 180 minutes.')
      return
    }
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/ucat/live-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          startAt: start,
          durationMinutes: minutes,
          studentIds: students.map((student) => student.id),
          attachments: draft.map((item) => item.placement),
        }),
      })
      const result: unknown = await response.json().catch(() => null)
      if (response.status >= 400 && response.status < 500) {
        setError(result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
          ? result.error
          : 'Could not create the online session. Check the details and try again.')
        return
      }
      if (!response.ok || !result || typeof result !== 'object' || !('sessionId' in result) || typeof result.sessionId !== 'string') throw new Error('Could not create the online session.')
      onCreated(result.sessionId)
    } catch {
      setError('The result is uncertain. Close this dialog and check Sessions before creating it again.')
      setUncertain(true)
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return (
    <UcatDialogShell
      open
      title="New online session"
      subtitle="Choose the schedule, students and teaching content."
      onClose={() => { if (!submitting.current) onClose() }}
      mobileFullscreen
      defaultExpanded
      hideCancel
      footerActions={(
        <>
          <Button type="button" variant="outline" className={tutorBtnOutline} onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form={formId} className={tutorBtnPrimary} disabled={busy || uncertain || !clock.timezones.ready}>
            {busy ? 'Creating…' : 'Create session'}
          </Button>
        </>
      )}
    >
      <Tabs value={tab} onValueChange={setTab} className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="shrink-0 border-b px-6 py-3">
          <TabsList aria-label="Session setup">
            <TabsTrigger value="details" disabled={busy}>Details</TabsTrigger>
            <TabsTrigger value="content" disabled={busy}>Content</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="details" forceMount className="m-0 min-h-0 flex-1 overflow-auto p-6 data-[state=inactive]:hidden">
          <form id={formId} noValidate onSubmit={submit} className="space-y-6">
            <fieldset className="space-y-4" disabled={busy}>
              <label className="block text-sm font-medium"><span className="mb-2 block">Session name</span><Input value={name} onChange={(event) => setName(event.target.value)} maxLength={150} required /></label>
              {!clock.timezones.ready ? clock.timezones.isError ? <div role="alert" className="space-y-2 text-sm"><p>Unable to load the scheduling timezone.</p><Button type="button" size="sm" variant="outline" onClick={() => void clock.timezones.retry()}>Retry</Button></div> : <p role="status" className="text-sm text-muted-foreground">Loading scheduling timezone…</p> : <p className="text-sm text-muted-foreground">Times are in {clock.timezone.replaceAll('_', ' ')}.</p>}
              <label className="block text-sm font-medium"><span className="mb-2 block">Date</span><Input type="date" value={clock.wall.date} onChange={(event) => clock.updateWall({ date: event.target.value })} required /></label>
              <label className="block text-sm font-medium"><span className="mb-2 block">Time</span><Input type="time" value={clock.wall.time} onChange={(event) => clock.updateWall({ time: event.target.value })} required /></label>
              {clock.candidates.length === 2 ? <div className="flex flex-wrap items-center gap-2" aria-label="Choose a UTC offset">{clock.candidates.map((instant) => <Button key={instant} type="button" size="sm" variant="outline" aria-pressed={clock.instant === instant} onClick={() => clock.selectInstant(instant)}>UTC{schedulingUtcOffset(instant, clock.timezone)}</Button>)}</div> : null}
              {clock.timezones.ready && clock.wall.date && clock.wall.time && !clock.instant ? <p role="status" className="text-sm text-destructive">{clock.candidates.length === 2 ? 'Choose which occurrence of this time to use.' : 'Choose a time that exists in this timezone.'}</p> : null}
              <label className="block text-sm font-medium"><span className="mb-2 block">Duration in minutes</span><Input type="number" min={15} max={180} value={duration} onChange={(event) => setDuration(event.target.value)} required /></label>
            </fieldset>
            <RosterStudentPicker sessionId={null} selected={students} setSelected={setStudents} disabled={busy} />
          </form>
        </TabsContent>
        <TabsContent value="content" forceMount inert={busy} className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden">
          <SessionPreparationWorkspace sessionId={null} active={tab === 'content'} draft={draft} setDraft={setDraft} />
        </TabsContent>
        {error ? <p role="alert" className="shrink-0 border-t px-6 py-3 text-sm text-destructive">{error}</p> : null}
      </Tabs>
    </UcatDialogShell>
  )
}

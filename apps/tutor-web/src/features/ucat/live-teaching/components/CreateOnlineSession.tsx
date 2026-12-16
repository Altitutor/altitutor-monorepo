'use client'

import { useRef, useState, type FormEvent } from 'react'
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from '@altitutor/ui'

export function CreateOnlineSession({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [duration, setDuration] = useState('60')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const submitting = useRef(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting.current || uncertain) return
    const start = new Date(`${date}T${time}`)
    const minutes = Number(duration)
    if (!name.trim() || !date || !time || Number.isNaN(start.valueOf()) || !Number.isInteger(minutes) || minutes < 15 || minutes > 180) {
      setError('Enter a name, date, time and duration from 15 to 180 minutes.')
      return
    }
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/ucat/live-sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), startAt: start.toISOString(), durationMinutes: minutes }) })
      const result: unknown = await response.json()
      if (!response.ok || !result || typeof result !== 'object' || !('sessionId' in result) || typeof result.sessionId !== 'string') throw new Error('Could not create the online session.')
      onCreated(result.sessionId)
    } catch {
      setError('The result is uncertain. Close this dialog and check Sessions before creating it again.')
      setUncertain(true)
      setBusy(false)
    }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
    <DialogContent className="sm:max-w-lg">
    <DialogHeader><DialogTitle>New online session</DialogTitle><DialogDescription>Create a standalone UCAT session</DialogDescription></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      <label className="block text-sm font-medium"><span className="mb-2 block">Session name</span><Input value={name} onChange={(event) => setName(event.target.value)} maxLength={150} required /></label>
      <label className="block text-sm font-medium"><span className="mb-2 block">Date</span><Input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
      <label className="block text-sm font-medium"><span className="mb-2 block">Time</span><Input type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></label>
      <label className="block text-sm font-medium"><span className="mb-2 block">Duration in minutes</span><Input type="number" min={15} max={180} value={duration} onChange={(event) => setDuration(event.target.value)} required /></label>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy || uncertain}>{busy ? 'Creating…' : 'Create session'}</Button></div>
    </form>
    </DialogContent>
  </Dialog>
}

'use client'

import { useEffect, useState } from 'react'
import { CalendarEventTimes, useCalendarTimezones } from '@altitutor/ui'

export function LiveSessionSchedule({ start, end }: { start: string; end: string }) {
  const timezones = useCalendarTimezones()
  return <div aria-label="Scheduled session time" className="flex items-baseline gap-2 text-sm text-muted-foreground [&_span]:text-sm [&_span]:leading-5">
    <span>Scheduled</span><CalendarEventTimes start={start} end={end} timezones={timezones} showDate />
  </div>
}

export function LiveSessionElapsed({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return null
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainingSeconds = seconds % 60
  const time = [hours > 0 ? String(hours).padStart(2, '0') : null, String(minutes).padStart(2, '0'), String(remainingSeconds).padStart(2, '0')].filter((part) => part !== null).join(':')
  return <p aria-label="Session elapsed time" className="text-sm text-muted-foreground">Elapsed {time}</p>
}

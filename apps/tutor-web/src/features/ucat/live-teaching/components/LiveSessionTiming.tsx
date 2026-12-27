'use client'

import { CalendarEventTimes, useCalendarTimezones } from '@altitutor/ui'

export function LiveSessionSchedule({ start, end }: { start: string; end: string }) {
  const timezones = useCalendarTimezones()
  return <div aria-label="Scheduled session time" className="flex items-baseline gap-2 text-sm text-muted-foreground [&_span]:text-sm [&_span]:leading-5">
    <span>Scheduled</span><CalendarEventTimes start={start} end={end} timezones={timezones} showDate />
  </div>
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import { addDays, format, startOfWeek } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@altitutor/ui';
import { DEFAULT_VENUE_TIMEZONE } from '@altitutor/shared';
import type { ClassSchedulePlanOccurrence } from '../types/schedule';

interface GeneratedTimetablePreviewProps {
  occurrences: ClassSchedulePlanOccurrence[];
  timezone?: string;
  calendarTimezone?: string;
  venueTimezone?: string;
}

export function GeneratedTimetablePreview({
  occurrences,
  timezone = DEFAULT_VENUE_TIMEZONE,
  venueTimezone = timezone,
  calendarTimezone = venueTimezone,
}: GeneratedTimetablePreviewProps) {
  const date = useMemo(() => new Intl.DateTimeFormat('en-CA', {
    timeZone: calendarTimezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }), [calendarTimezone]);
  const time = useMemo(() => new Intl.DateTimeFormat('en-AU', {
    timeZone: calendarTimezone, hour: 'numeric', minute: '2-digit',
  }), [calendarTimezone]);
  const venueDateTime = useMemo(() => new Intl.DateTimeFormat('en-AU', {
    timeZone: venueTimezone, dateStyle: 'medium', timeStyle: 'short',
  }), [venueTimezone]);
  const showVenueTimezone = venueTimezone !== calendarTimezone;
  const sortedOccurrences = useMemo(
    () => [...occurrences].sort((left, right) => left.start_at.localeCompare(right.start_at)),
    [occurrences]
  );
  const firstDate = sortedOccurrences[0] ? date.format(new Date(sortedOccurrences[0].start_at)) : '2000-01-03';
  const [anchor, setAnchor] = useState(() => new Date(`${firstDate}T12:00:00`));

  useEffect(() => {
    setAnchor(new Date(`${firstDate}T12:00:00`));
  }, [firstDate]);

  const weekStart = startOfWeek(anchor, { weekStartsOn: 1 });
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const occurrencesByDate = useMemo(() => {
    const result = new Map<string, ClassSchedulePlanOccurrence[]>();
    for (const occurrence of sortedOccurrences) {
      const key = date.format(new Date(occurrence.start_at));
      result.set(key, [...(result.get(key) ?? []), occurrence]);
    }
    return result;
  }, [date, sortedOccurrences]);

  if (sortedOccurrences.length === 0) {
    return <div className="rounded-md border p-4 text-sm text-muted-foreground">No Sessions will be generated.</div>;
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-medium">Generated timetable</h3>
            <p className="text-xs text-muted-foreground">{calendarTimezone.replaceAll('_', ' ')}</p>
            {timezone !== calendarTimezone && <p className="text-xs text-muted-foreground">
              Repeats in {timezone.replaceAll('_', ' ')}
            </p>}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="icon" aria-label="Previous week" onClick={() => setAnchor((current) => addDays(current, -7))}><ChevronLeft className="h-4 w-4" /></Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setAnchor(new Date(`${firstDate}T12:00:00`))}>First week</Button>
            <Button type="button" variant="outline" size="icon" aria-label="Next week" onClick={() => setAnchor((current) => addDays(current, 7))}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
        <div className="overflow-x-auto rounded-md border">
          <div className="grid min-w-[700px] grid-cols-7 overflow-hidden">
            {days.map((day) => {
              const key = format(day, 'yyyy-MM-dd');
              const dayOccurrences = occurrencesByDate.get(key) ?? [];
              return (
                <div key={key} className="min-h-36 border-r last:border-r-0">
                  <div className="border-b bg-muted/40 p-2 text-center text-xs font-medium">{format(day, 'EEE dd MMM')}</div>
                  <div className="space-y-2 p-2">
                    {dayOccurrences.map((occurrence) => (
                      <div key={`${occurrence.source_key}-${occurrence.start_at}`} className="rounded-md border border-primary/30 bg-primary/5 p-2 text-xs">
                        <div className="font-medium">{time.format(new Date(occurrence.start_at))}–{time.format(new Date(occurrence.end_at))}</div>
                        {showVenueTimezone && <div className="text-muted-foreground">
                          {venueDateTime.formatRange(new Date(occurrence.start_at), new Date(occurrence.end_at))}
                          {' · '}{venueTimezone.replaceAll('_', ' ')}
                        </div>}
                        <div className="truncate text-muted-foreground">{occurrence.room ?? 'No room'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">All potential Sessions ({sortedOccurrences.length})</h3>
        <div className="max-h-72 overflow-auto rounded-md border">
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Time</TableHead>{showVenueTimezone && <TableHead>{venueTimezone.replaceAll('_', ' ')}</TableHead>}<TableHead>Room</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {sortedOccurrences.map((occurrence) => (
                <TableRow key={`${occurrence.source_key}-${occurrence.start_at}`}>
                  <TableCell>{new Date(occurrence.start_at).toLocaleDateString('en-AU', { timeZone: calendarTimezone, dateStyle: 'medium' })}</TableCell>
                  <TableCell>{time.format(new Date(occurrence.start_at))}–{time.format(new Date(occurrence.end_at))}</TableCell>
                  {showVenueTimezone && <TableCell>{venueDateTime.formatRange(new Date(occurrence.start_at), new Date(occurrence.end_at))}</TableCell>}
                  <TableCell>{occurrence.room ?? '—'}</TableCell>
                  <TableCell className="capitalize">{occurrence.action.toLowerCase()}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { addDays, startOfWeek, format, parse, isValid } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useSessionsWithDetails } from '../hooks/useSessionsQuery';
import { useInterviewRoundEvents } from '../hooks/useInterviewRoundEvents';
import type { Tables } from '@altitutor/shared';
import { cn } from '@/shared/utils/index';
import { CalendarEventTimes, useCalendarTimezones } from '@altitutor/ui';
import { schedulingCalendarSegment, schedulingDateKey, schedulingMinutes } from '@altitutor/shared';
import { layoutCalendarColumns } from '../utils/calendarLayout';
import { SessionsCard } from './SessionsCard';
import { InterviewRoundCalendarCard, InterviewRoundInfoDialog } from './InterviewRoundCalendarCard';
import { filterInterviewRoundEvents, type InterviewRoundCalendarEvent } from '../utils/interviewRoundEvents';
import { calendarHours } from '../utils/calendarHours';
import { isStudentAbsentInCalendar, shouldDimSessionInCalendar } from '../utils/attendanceDerivation';
import { Button } from "@altitutor/ui";

type CalendarSource = Pick<import('../hooks/useSessionsTable').UseSessionsTableReturn,'classesById'|'subjectsById'|'sessionStaff'|'sessionStudents'|'tutorLogs'> & {sessions:Tables<'sessions'>[]};
const DEFAULT_SLOT_HEIGHT = 132;
type Props = {
  source?: CalendarSource;
  compact?: boolean;
  roundEvents?: InterviewRoundCalendarEvent[];
  expandToSessions?: boolean;
  focusedStudentId?: string;
  visibleProperties?: string[];
  onRangeChange?: (from:string,to:string) => void;
  onOpenSession?: (id: string) => void;
  renderSessionActions?: (session: Tables<'sessions'>) => ReactNode;
  initialDate?: string;
  initialViewMode?: 'day' | 'week';
  daysVisible?: 1 | 3 | 7;
  preview?: {
    startAt: string;
    endAt: string;
    title: string;
    description?: string;
  };
};

function parseDateParam(value?: string): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = parse(value, 'yyyy-MM-dd', new Date());
  return isValid(parsed) ? parsed : null;
}

export function SessionsCalendarView({ expandToSessions = true, focusedStudentId, onOpenSession, renderSessionActions, initialDate, initialViewMode, daysVisible, source, roundEvents: providedRounds, visibleProperties, onRangeChange, preview, compact = false }: Props) {
  const timezones = useCalendarTimezones();
  const { timezone } = timezones;
  const dayKey = (instant: string) => schedulingDateKey(new Date(instant), timezone);
  const clockMinutes = (instant: string) => schedulingMinutes(instant, timezone);
  const segment = (start: string | null, end: string | null, date: string) =>
    start && end ? schedulingCalendarSegment(start, end, date, timezone) : null;
  const today = dayKey(new Date().toISOString());
  const parsedInitialDate = useMemo(() => parseDateParam(initialDate), [initialDate]);
  const [selectedAnchor, setAnchor] = useState<Date | null>(parsedInitialDate);
  const anchor = useMemo(() => selectedAnchor ?? parseDateParam(today)!, [selectedAnchor, today]);
  const [selectedRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [slotHeight, setSlotHeight] = useState(DEFAULT_SLOT_HEIGHT);
  useEffect(() => {if(parsedInitialDate) setAnchor(parsedInitialDate)},[parsedInitialDate]);
  const dayCount = daysVisible ?? (initialViewMode === 'day' ? 1 : 7);
  const rangeStart = useMemo(() => dayCount === 7 ? startOfWeek(anchor, { weekStartsOn: 1 }) : anchor, [anchor, dayCount]);
  const rangeEnd = useMemo(() => addDays(rangeStart, dayCount - 1), [rangeStart, dayCount]);

  const { data:fetchedData } = useSessionsWithDetails({
    rangeStart: format(rangeStart, 'yyyy-MM-dd'),
    rangeEnd: format(rangeEnd, 'yyyy-MM-dd'),
    timezone,
    includeInactive: false // Only show active sessions in calendar view
  }, {enabled:!source});
  const data = source ?? fetchedData;
  const from = format(rangeStart,'yyyy-MM-dd');
  const to = format(rangeEnd,'yyyy-MM-dd');
  const { data: fetchedRounds = [] } = useInterviewRoundEvents(from, to, providedRounds === undefined, timezone);
  const roundEvents = providedRounds ?? filterInterviewRoundEvents(fetchedRounds, {});
  const selectedRound = roundEvents.find((round) => round.id === selectedRoundId) ?? null;
  useEffect(() => onRangeChange?.(from,to),[from,to,onRangeChange]);
  const showProperty = (key:string) => !visibleProperties || visibleProperties.includes(key);

  const days = useMemo(
    () => Array.from({ length: dayCount }, (_, index) => addDays(rangeStart, index)),
    [dayCount, rangeStart],
  );
  const previewStartDay = preview ? dayKey(preview.startAt) : '';
  const previewEndDay = preview ? dayKey(preview.endAt) : '';
  const previewSegments = new Map(days.flatMap((day) => {
    const key = format(day, 'yyyy-MM-dd');
    if (!preview || key < previewStartDay || key > previewEndDay) return [];
    const startMinutes = key === previewStartDay ? clockMinutes(preview.startAt) : 0;
    const endMinutes = key === previewEndDay ? clockMinutes(preview.endAt) : 1440;
    return endMinutes > startMinutes ? [[key, { startMinutes, endMinutes }] as const] : [];
  }));

  // Time grid similar to classes timetable
  const calendarSessions = data?.sessions ?? [];
  const { firstHour, slots } = calendarHours(expandToSessions ? [
    ...days.flatMap((day) => {
      const date = format(day, 'yyyy-MM-dd');
      return [
        ...calendarSessions.map((session) => segment(session.start_at, session.end_at, date)),
        ...roundEvents.map((round) => segment(round.scheduledAt, round.endAt, date)),
      ].filter((interval) => interval !== null);
    }),
    ...previewSegments.values(),
  ] : [], compact);

  const getDaySessions = (d: Date): Tables<'sessions'>[] => {
    const sessions = ((data?.sessions as Tables<'sessions'>[]) || [])
      .filter((s: Tables<'sessions'>) => segment(s.start_at, s.end_at, format(d, "yyyy-MM-dd")));
    return sessions as Tables<'sessions'>[];
  };

  // Helpers to compute block positions
  const minutesFromStart = (isoString: string) => {
    const minutes = clockMinutes(isoString);
    return minutes - (firstHour * 60);
  };

  const dimSession = (sessionId: string, students: CalendarSource['sessionStudents'][string]) => {
    if (!focusedStudentId) return shouldDimSessionInCalendar(students);
    const student = students.find(({ id }) => id === focusedStudentId);
    return Boolean(student && isStudentAbsentInCalendar(student, Boolean(data?.tutorLogs?.[sessionId])));
  };

  // Current time indicator
  const now = new Date().toISOString();
  const currentMinutesFromStart = minutesFromStart(now);
  const showTodayIndicator = currentMinutesFromStart >= 0 && currentMinutesFromStart < slots.length * 60;

  const periodLabel = dayCount === 7 ? 'week' : dayCount === 1 ? 'day' : 'three days';

  const handlePrevious = () => {
    setAnchor(addDays(anchor, -dayCount));
  };

  const handleNext = () => {
    setAnchor(addDays(anchor, dayCount));
  };

  const handleToday = () => {
    setAnchor(null);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" aria-label="Sessions calendar">
      <div className="flex shrink-0 items-center justify-end gap-3">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>Zoom</span>
          <input aria-label="Calendar vertical zoom" type="range" min={60} max={240} step={6} value={slotHeight} onChange={(event) => setSlotHeight(Number(event.target.value))} onDoubleClick={() => setSlotHeight(DEFAULT_SLOT_HEIGHT)} className="w-24 accent-primary" title="Double-click to reset zoom" />
        </label>


        <div className="flex gap-2">
          <Button variant="outline" aria-label={`Previous ${periodLabel}`} onClick={handlePrevious}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" onClick={handleToday}>Today</Button>
          <Button variant="outline" aria-label={`Next ${periodLabel}`} onClick={handleNext}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div
        role="region"
        aria-label="Sessions calendar grid"
        tabIndex={0}
        className="relative min-h-0 min-w-0 flex-1 overflow-auto"
      >
        <div
          className="grid content-start gap-0 min-h-full relative bg-background"
          style={{ gridTemplateColumns: compact
            ? `60px repeat(${days.length}, minmax(105px, 1fr))`
            : `minmax(80px, 100px) repeat(${days.length}, minmax(150px, 1fr))` }}
        >
          {/* Headers */}
          <div className="sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-xs">{timezone.replaceAll("_", " ")}</div>
          {days.map((d) => {
            const isToday = format(d, "yyyy-MM-dd") === today;
            return (
              <div key={d.toISOString()} className={cn(
                "sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-sm",
                isToday && "bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300"
              )}>
                {format(d, 'EEE dd MMM')}
              </div>
            );
          })}

          {/* Rows */}
          {slots.map((hour, idx) => (
            <div key={hour} className="contents">
              <div style={{ height: slotHeight }} className="sticky left-0 z-10 p-2 text-sm bg-muted/30 border-b border-r text-center font-medium flex items-center justify-center">
                {format(new Date(2000, 0, 1, hour, 0), 'h a')}
              </div>
              {days.map((d, _dayIdx) => {
                const isToday = format(d, "yyyy-MM-dd") === today;
                return (
                  <div key={`${d.toISOString()}-${hour}`} className={cn(
                    "relative border-b border-r",
                    isToday ? "bg-blue-50/30 dark:bg-blue-900/10" : "bg-background"
                  )} style={{ height: slotHeight }}>
                    {idx === 0 && (
                      <div className="absolute inset-0" style={{ height: `${slots.length * slotHeight}px` }}>
                        {/* Today indicator line */}
                        {isToday && showTodayIndicator && (
                          <div
                            className="absolute left-0 right-0 z-30 pointer-events-none"
                            style={{ top: `${(currentMinutesFromStart / 60) * slotHeight}px` }}
                          >
                            <div className="flex items-center">
                              <div className="w-2 h-2 rounded-full bg-red-500 -ml-1" />
                              <div className="flex-1 h-0.5 bg-red-500" />
                            </div>
                          </div>
                        )}
                        {(() => {
                        const dayKey = format(d, 'yyyy-MM-dd');
                        const eventStart = (start: string | null, end: string | null) => segment(start, end, dayKey)?.startMinutes ?? 0;
                        const eventEnd = (start: string | null, end: string | null) => segment(start, end, dayKey)?.endMinutes ?? 0;
                        const daySessions = getDaySessions(d).sort((a: Tables<'sessions'>, b: Tables<'sessions'>) => new Date(a.start_at ?? 0).getTime() - new Date(b.start_at ?? 0).getTime());
                        // Dedupe by id (same session can appear in multiple days if it spans midnight)
                        const seenIds = new Set<string>();
                        const deduped = daySessions.filter((s: Tables<'sessions'>) => {
                          if (seenIds.has(s.id)) return false;
                          seenIds.add(s.id);
                          return true;
                        });
                        // Separate ADMIN_SHIFT sessions from regular sessions
                        // ADMIN_SHIFT sessions are long-duration availability windows and should not be grouped with regular sessions
                        const adminShiftSessions = deduped.filter((s: Tables<'sessions'>) => s.type === 'ADMIN_SHIFT');
                        const regularSessions = deduped.filter((s: Tables<'sessions'>) => s.type !== 'ADMIN_SHIFT');
                        const dayRounds = roundEvents.filter((round) => segment(round.scheduledAt, round.endAt, dayKey));
                        const dayPreview = previewSegments.get(format(d, 'yyyy-MM-dd'));
                        const dayPlacements = new Map(
                          layoutCalendarColumns([
                            ...regularSessions.flatMap((session) => session.start_at && session.end_at ? [{
                              id: session.id,
                              startMinutes: eventStart(session.start_at, session.end_at),
                              endMinutes: eventEnd(session.start_at, session.end_at),
                            }] : []),
                            ...dayRounds.map((round) => ({
                              id: `round:${round.id}`,
                              startMinutes: eventStart(round.scheduledAt, round.endAt),
                              endMinutes: eventEnd(round.scheduledAt, round.endAt),
                            })),
                            ...(dayPreview ? [{ id: 'meeting-preview', ...dayPreview }] : []),
                          ]).map((placement) => [placement.id, placement]),
                        );

                        // Build overlap groups for regular sessions only (exclude ADMIN_SHIFT)
                        // Fix: Check if session overlaps with ANY session in the group, not just the first one
                        const regularGroups: Tables<'sessions'>[][] = [];
                        const processed = new Set<string>();
                        regularSessions.forEach((s: Tables<'sessions'>) => {
                          if (processed.has(s.id)) return;
                          const group: Tables<'sessions'>[] = [s];
                          processed.add(s.id);

                          // Keep checking for new overlaps until no more sessions can be added
                          let foundNewOverlap = true;
                          while (foundNewOverlap) {
                            foundNewOverlap = false;
                            regularSessions.forEach((o: Tables<'sessions'>) => {
                              if (processed.has(o.id)) return;
                              const oStart = eventStart(o.start_at, o.end_at);
                              const oEnd = eventEnd(o.start_at, o.end_at);

                              // Check if o overlaps with ANY session already in the group
                              const overlapsWithGroup = group.some((groupSession: Tables<'sessions'>) => {
                                const gStart = eventStart(groupSession.start_at, groupSession.end_at);
                                const gEnd = eventEnd(groupSession.start_at, groupSession.end_at);
                                // Events that end exactly when another starts should NOT overlap
                                // Use strict comparison: gStart < oEnd && gEnd > oStart
                                return gStart < oEnd && gEnd > oStart;
                              });

                              if (overlapsWithGroup) {
                                group.push(o);
                                processed.add(o.id);
                                foundNewOverlap = true;
                              }
                            });
                          }

                          regularGroups.push(group);
                        });

                        // Create ADMIN_SHIFT groups (one session per group)
                        const adminShiftGroups: Tables<'sessions'>[][] = [];
                        adminShiftSessions.forEach((s: Tables<'sessions'>) => {
                          adminShiftGroups.push([s]);
                        });

                        const blocks: React.JSX.Element[] = [];

                        if (preview && dayPreview) {
                          const placement = dayPlacements.get('meeting-preview');
                          const width = 95 / (placement?.columnCount ?? 1);
                          blocks.push(
                            <div
                              key="meeting-preview"
                              role="note"
                              aria-label={`Preview: ${preview.title}`}
                              className="absolute z-10 overflow-hidden rounded-md border-2 border-dashed border-primary bg-background p-2 text-xs shadow-sm"
                              style={{
                                top: `${((dayPreview.startMinutes - firstHour * 60) / 60) * slotHeight}px`,
                                height: `${Math.max(45, ((dayPreview.endMinutes - dayPreview.startMinutes) / 60) * slotHeight)}px`,
                                left: `${(placement?.column ?? 0) * width + 2.5}%`,
                                width: `${width}%`,
                              }}
                            >
                              <p className="truncate font-semibold">Preview: {preview.title}</p>
                              <CalendarEventTimes start={preview.startAt} end={preview.endAt} timezones={timezones} />
                              {preview.description && <p className="truncate">{preview.description}</p>}
                            </div>,
                          );
                        }

                        // Render ADMIN_SHIFT sessions FIRST (behind) with lower z-index
                        adminShiftGroups.forEach((group) => {
                          const total = group.length;
                          const columnWidth = total > 1 ? 95 / total : 95;
                          group.forEach((s: Tables<'sessions'>, idx: number) => {
                            const sStartMinutes = eventStart(s.start_at, s.end_at);
                            const sEndMinutes = eventEnd(s.start_at, s.end_at);
                            const top = Math.max(0, ((eventStart(s.start_at, s.end_at) - firstHour * 60) / 60) * slotHeight);
                            const height = Math.max(30, ((sEndMinutes - sStartMinutes) / 60) * slotHeight);
                            const left = (idx * columnWidth) + 2.5;

                            const cls = data?.classesById?.[s.class_id ?? ''];
                            const subjectId = s.subject_id ?? cls?.subject_id;
                            const subj = subjectId ? data?.subjectsById?.[subjectId] : undefined;
                            const sessionStudents = (data?.sessionStudents?.[s.id] ?? []);
                            const sessionStaff = (data?.sessionStaff?.[s.id] ?? []);

                            // Calculate actual pixel dimensions for smart sizing
                            const cardHeight = Math.max(height, 45);
                            // Estimate width: assume column is ~150-200px wide, calculate from percentage
                            const estimatedColumnWidth = 180; // Approximate column width for week view
                            const cardWidth = (columnWidth / 100) * estimatedColumnWidth;

                            blocks.push(
                              <div
                                key={`admin-${d.toISOString()}-${s.id}-${idx}`}
                                className={cn("absolute", dimSession(s.id, sessionStudents) && "opacity-50")}
                                style={{ top: `${top}px`, height: `${cardHeight}px`, left: `${left}%`, width: `${columnWidth}%`, zIndex: 5, minHeight: '45px' }}
                                onClick={() => onOpenSession && onOpenSession(s.id)}
                              >
                                <SessionsCard
                                  timezones={timezones}
                                  hasTutorLog={Boolean(data?.tutorLogs?.[s.id])}
                                  details={{classData:cls,subject:subj,staff:sessionStaff,students:sessionStudents}}
                                  session={s}
                                  actions={renderSessionActions?.(s)}
                                  classData={showProperty("class") ? cls : undefined}
                                  subject={showProperty("class") ? subj : undefined}
                                  staff={showProperty("staff") ? sessionStaff : []}
                                  students={showProperty("students") ? sessionStudents : []}
                                  onClick={() => {}}
                                  isCalendarView={true}
                                  cardHeight={cardHeight}
                                  cardWidth={cardWidth}
                                />
                              </div>
                            );
                          });
                        });

                        // Render regular sessions AFTER (on top) with higher z-index
                        regularGroups.forEach((group) => {
                          const placements = dayPlacements;
                          group.forEach((s: Tables<'sessions'>, idx: number) => {
                            const placement = placements.get(s.id);
                            const total = placement?.columnCount ?? 1;
                            const column = placement?.column ?? 0;
                            const columnWidth = total > 1 ? 95 / total : 95;
                            const sStartMinutes = eventStart(s.start_at, s.end_at);
                            const sEndMinutes = eventEnd(s.start_at, s.end_at);
                            const top = Math.max(0, ((eventStart(s.start_at, s.end_at) - firstHour * 60) / 60) * slotHeight);
                            const height = Math.max(30, ((sEndMinutes - sStartMinutes) / 60) * slotHeight);
                            const left = column * columnWidth + 2.5;

                            const cls = data?.classesById?.[s.class_id ?? ''];
                            const subjectId = s.subject_id ?? cls?.subject_id;
                            const subj = subjectId ? data?.subjectsById?.[subjectId] : undefined;
                            const sessionStudents = (data?.sessionStudents?.[s.id] ?? []);
                            const sessionStaff = (data?.sessionStaff?.[s.id] ?? []);

                            // Calculate actual pixel dimensions for smart sizing
                            const cardHeight = Math.max(height, 45);
                            // Estimate width: assume column is ~150-200px wide, calculate from percentage
                            const estimatedColumnWidth = 180; // Approximate column width for week view
                            const cardWidth = (columnWidth / 100) * estimatedColumnWidth;

                            blocks.push(
                              <div
                                key={`reg-${d.toISOString()}-${s.id}-${idx}`}
                                className={cn("absolute", dimSession(s.id, sessionStudents) && "opacity-50")}
                                style={{ top: `${top}px`, height: `${cardHeight}px`, left: `${left}%`, width: `${columnWidth}%`, zIndex: 10, minHeight: '45px' }}
                                onClick={() => onOpenSession && onOpenSession(s.id)}
                              >
                                <SessionsCard
                                  timezones={timezones}
                                  hasTutorLog={Boolean(data?.tutorLogs?.[s.id])}
                                  details={{classData:cls,subject:subj,staff:sessionStaff,students:sessionStudents}}
                                  session={s}
                                  actions={renderSessionActions?.(s)}
                                  classData={showProperty("class") ? cls : undefined}
                                  subject={showProperty("class") ? subj : undefined}
                                  staff={showProperty("staff") ? sessionStaff : []}
                                  students={showProperty("students") ? sessionStudents : []}
                                  onClick={() => {}}
                                  isCalendarView={true}
                                  cardHeight={cardHeight}
                                  cardWidth={cardWidth}
                                />
                              </div>
                            );
                          });
                        });
                        dayRounds.forEach((round) => {
                          const placement = dayPlacements.get(`round:${round.id}`);
                          const total = placement?.columnCount ?? 1;
                          const column = placement?.column ?? 0;
                          const columnWidth = total > 1 ? 95 / total : 95;
                          const startMinutes = eventStart(round.scheduledAt, round.endAt);
                          const endMinutes = eventEnd(round.scheduledAt, round.endAt);
                          const top = Math.max(0, ((eventStart(round.scheduledAt, round.endAt) - firstHour * 60) / 60) * slotHeight);
                          const height = Math.max(30, ((endMinutes - startMinutes) / 60) * slotHeight);
                          blocks.push(
                            <div
                              key={round.id}
                              className="absolute"
                              style={{ top: `${top}px`, height: `${Math.max(height, 45)}px`, left: `${column * columnWidth + 2.5}%`, width: `${columnWidth}%`, zIndex: 10, minHeight: '45px' }}
                            >
                              <InterviewRoundCalendarCard timezones={timezones} round={round} onOpen={() => setSelectedRoundId(round.id)} />
                            </div>
                          );
                        });
                          return blocks;
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <InterviewRoundInfoDialog round={selectedRound} onClose={() => setSelectedRoundId(null)} />
    </div>
  );
}



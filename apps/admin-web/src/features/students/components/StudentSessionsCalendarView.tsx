"use client";

import { useMemo, useState } from 'react';
import { addDays, startOfWeek, endOfWeek, format, parseISO } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useSessionsWithDetails } from '@/features/sessions/hooks/useSessionsQuery';
import type { Tables } from '@altitutor/shared';
import { cn } from '@/shared/utils/index';
import { useCalendarTimezones } from '@altitutor/ui';
import { schedulingDateKey, schedulingMinutes } from '@altitutor/shared';
import { calendarEndMinutes, sessionCalendarHours } from '@/features/sessions/utils/calendarHours';
import { layoutCalendarColumns } from '@/features/sessions/utils/calendarLayout';
import { SessionsCard } from '@/features/sessions/components/SessionsCard';
import { Button } from "@altitutor/ui";

interface StudentSessionsCalendarViewProps {
  studentId?: string;
  parentId?: string;
  onOpenSession?: (id: string) => void;
  classId?: string;
}

export function StudentSessionsCalendarView({ 
  studentId,
  parentId,
  onOpenSession,
  classId 
}: StudentSessionsCalendarViewProps) {
  const timezones = useCalendarTimezones();
  const { timezone } = timezones;
  const clockMinutes = (instant: string) => schedulingMinutes(instant, timezone);
  const endMinutesFor = (start: string, end: string) => calendarEndMinutes(start, end, timezone);
  const todayKey = schedulingDateKey(new Date(), timezone);
  const [selectedAnchor, setAnchor] = useState<Date | null>(null);
  const anchor = useMemo(() => selectedAnchor ?? parseISO(todayKey), [selectedAnchor, todayKey]);
  const weekStart = useMemo(() => startOfWeek(anchor, { weekStartsOn: 1 }), [anchor]);
  const weekEnd = useMemo(() => endOfWeek(anchor, { weekStartsOn: 1 }), [anchor]);
  
  const rangeStartStr = format(weekStart, 'yyyy-MM-dd');
  const rangeEndStr = format(weekEnd, 'yyyy-MM-dd');
  
  const { data } = useSessionsWithDetails({ 
    rangeStart: rangeStartStr, 
    rangeEnd: rangeEndStr,
    timezone,
    studentId: studentId || undefined,
    parentId: parentId || undefined,
    classId,
    includeInactive: false // Only show active sessions in calendar view
  });

  // Time grid similar to classes timetable
  const { firstHour, slots } = sessionCalendarHours(data?.sessions ?? [], timezone);
  const slotHeight = 75; // px per hour

  const getDaySessions = (d: Date): Tables<'sessions'>[] => {
    const allSessions = (data?.sessions as Tables<'sessions'>[]) || [];
    const sessions = allSessions
      .filter((s: Tables<'sessions'>) => s.start_at && schedulingDateKey(new Date(s.start_at), timezone) === format(d, 'yyyy-MM-dd'));
    return sessions as Tables<'sessions'>[];
  };

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  // Helpers to compute block positions
  const minutesFromStart = (isoString: string) => {
    const minutes = clockMinutes(isoString);
    return minutes - (firstHour * 60);
  };

  // Current time indicator
  const now = new Date();
  const todayDayIndex = days.findIndex(d => format(d, 'yyyy-MM-dd') === todayKey);
  // For current time indicator, use local time (user's current time)
  const currentMinutesFromStart = clockMinutes(now.toISOString()) - (firstHour * 60);
  const showTodayIndicator = todayDayIndex >= 0 && currentMinutesFromStart >= 0 && currentMinutesFromStart < (slots.length * 60);

  return (
    <div className="flex flex-col gap-3 h-full">
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setAnchor(addDays(anchor, -7))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" onClick={() => setAnchor(null)}>Today</Button>
        <Button variant="outline" onClick={() => setAnchor(addDays(anchor, 7))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-auto relative">
        <div
          className="grid gap-0 relative bg-background"
          style={{ gridTemplateColumns: `minmax(80px, 100px) repeat(7, minmax(150px, 1fr))` }}
        >
          {/* Headers */}
          <div className="sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-xs">Time</div>
          {days.map((d) => {
            const isToday = format(d, 'yyyy-MM-dd') === todayKey;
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
              <div className="sticky left-0 z-10 p-2 text-sm bg-muted/30 border-b border-r text-center font-medium h-[75px] flex items-center justify-center">
                {format(new Date(2000, 0, 1, hour, 0), 'h a')}
              </div>
              {days.map((d, _dayIdx) => {
                const isToday = format(d, 'yyyy-MM-dd') === todayKey;
                return (
                  <div key={`${d.toISOString()}-${hour}`} className={cn(
                    "relative border-b border-r h-[75px]",
                    isToday ? "bg-blue-50/30 dark:bg-blue-900/10" : "bg-background"
                  )}>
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
                        const daySessions = getDaySessions(d).sort((a: Tables<'sessions'>, b: Tables<'sessions'>) => new Date(a.start_at ?? 0).getTime() - new Date(b.start_at ?? 0).getTime());
                        // Separate ADMIN_SHIFT sessions from regular sessions
                        // ADMIN_SHIFT sessions are long-duration availability windows and should not be grouped with regular sessions
                        const adminShiftSessions = daySessions.filter((s: Tables<'sessions'>) => s.type === 'ADMIN_SHIFT');
                        const regularSessions = daySessions.filter((s: Tables<'sessions'>) => s.type !== 'ADMIN_SHIFT');
                        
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
                              const oStart = clockMinutes(o.start_at ?? '');
                              const oEnd = endMinutesFor(o.start_at ?? '', o.end_at ?? '');
                              
                              // Check if o overlaps with ANY session already in the group
                              const overlapsWithGroup = group.some((groupSession: Tables<'sessions'>) => {
                                const gStart = clockMinutes(groupSession.start_at ?? '');
                                const gEnd = endMinutesFor(groupSession.start_at ?? '', groupSession.end_at ?? '');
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
                        
                        // Render ADMIN_SHIFT sessions FIRST (behind) with lower z-index
                        adminShiftGroups.forEach((group) => {
                          const total = group.length;
                          const columnWidth = total > 1 ? 95 / total : 95;
                          group.forEach((s: Tables<'sessions'>, idx: number) => {
                            const sStartMinutes = clockMinutes(s.start_at ?? '');
                            const sEndMinutes = endMinutesFor(s.start_at ?? '', s.end_at ?? '');
                            const top = Math.max(0, (minutesFromStart(s.start_at ?? '') / 60) * slotHeight);
                            const height = Math.max(30, ((sEndMinutes - sStartMinutes) / 60) * slotHeight);
                            const left = (idx * columnWidth) + 2.5;
                            
                            const cls = data?.classesById?.[s.class_id ?? ''];
                            const subjectId = s.subject_id ?? cls?.subject_id;
                            const subj = subjectId ? data?.subjectsById?.[subjectId] : undefined;
                            const sessionStudents = (data?.sessionStudents?.[s.id] ?? []) as Array<Tables<'students'> & { planned_absence?: boolean; is_extra?: boolean }>;
                            const sessionStaff = (data?.sessionStaff?.[s.id] ?? []) as Array<Tables<'staff'> & { planned_absence?: boolean; is_swapped_in?: boolean }>;
                            
                            // Calculate actual pixel dimensions for smart sizing
                            const cardHeight = Math.max(height, 45);
                            // Estimate width: assume column is ~150-200px wide, calculate from percentage
                            const estimatedColumnWidth = 180; // Approximate column width for week view
                            const cardWidth = (columnWidth / 100) * estimatedColumnWidth;
                            
                            blocks.push(
                              <div
                                key={s.id}
                                className="absolute"
                                style={{ top: `${top}px`, height: `${cardHeight}px`, left: `${left}%`, width: `${columnWidth}%`, zIndex: 5, minHeight: '45px' }}
                                onClick={() => onOpenSession && onOpenSession(s.id)}
                              >
                                <SessionsCard
                                  timezones={timezones}
                                  hasTutorLog={Boolean(data?.tutorLogs?.[s.id])}
                                  session={s}
                                  classData={cls}
                                  subject={subj}
                                  staff={sessionStaff}
                                  students={sessionStudents}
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
                          const placements = new Map(
                            layoutCalendarColumns(
                              group.map((session) => ({
                                id: session.id,
                                startMinutes: clockMinutes(session.start_at ?? ''),
                                endMinutes: endMinutesFor(session.start_at ?? '', session.end_at ?? ''),
                              })),
                            ).map((placement) => [placement.id, placement]),
                          );
                          group.forEach((s: Tables<'sessions'>) => {
                            const placement = placements.get(s.id);
                            const total = placement?.columnCount ?? 1;
                            const column = placement?.column ?? 0;
                            const columnWidth = total > 1 ? 95 / total : 95;
                            const sStartMinutes = clockMinutes(s.start_at ?? '');
                            const sEndMinutes = endMinutesFor(s.start_at ?? '', s.end_at ?? '');
                            const top = Math.max(0, (minutesFromStart(s.start_at ?? '') / 60) * slotHeight);
                            const height = Math.max(30, ((sEndMinutes - sStartMinutes) / 60) * slotHeight);
                            const left = column * columnWidth + 2.5;
                            
                            const cls = data?.classesById?.[s.class_id ?? ''];
                            const subjectId = s.subject_id ?? cls?.subject_id;
                            const subj = subjectId ? data?.subjectsById?.[subjectId] : undefined;
                            const sessionStudents = (data?.sessionStudents?.[s.id] ?? []) as Array<Tables<'students'> & { planned_absence?: boolean; is_extra?: boolean }>;
                            const sessionStaff = (data?.sessionStaff?.[s.id] ?? []) as Array<Tables<'staff'> & { planned_absence?: boolean; is_swapped_in?: boolean }>;
                            
                            // Calculate actual pixel dimensions for smart sizing
                            const cardHeight = Math.max(height, 45);
                            // Estimate width: assume column is ~150-200px wide, calculate from percentage
                            const estimatedColumnWidth = 180; // Approximate column width for week view
                            const cardWidth = (columnWidth / 100) * estimatedColumnWidth;
                            
                            blocks.push(
                              <div
                                key={s.id}
                                className="absolute"
                                style={{ top: `${top}px`, height: `${cardHeight}px`, left: `${left}%`, width: `${columnWidth}%`, zIndex: 10, minHeight: '45px' }}
                                onClick={() => onOpenSession && onOpenSession(s.id)}
                              >
                                <SessionsCard
                                  timezones={timezones}
                                  hasTutorLog={Boolean(data?.tutorLogs?.[s.id])}
                                  session={s}
                                  classData={cls}
                                  subject={subj}
                                  staff={sessionStaff}
                                  students={sessionStudents}
                                  onClick={() => {}}
                                  isCalendarView={true}
                                  cardHeight={cardHeight}
                                  cardWidth={cardWidth}
                                />
                              </div>
                            );
                          });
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
    </div>
  );
}

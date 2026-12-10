'use client';

import { sessionCalendarHours } from '@/features/sessions/utils/calendarHours';
import { useMemo, useState, useEffect } from 'react';
import { addDays, startOfWeek, endOfWeek, format, isSameDay } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@altitutor/ui';
import { useSessionsWithDetails } from '@/features/sessions/hooks/useSessionsQuery';
import { SessionsCard } from '@/features/sessions/components/SessionsCard';
import { adelaideTimeToMinutes } from '@/shared/utils/datetime';
import { adelaideCalendarDate } from '../utils/enrollmentStartDates';
import { cn } from '@/shared/utils';
import type { Tables, ClassWithExpandedSubject } from '@altitutor/shared';
import type { AssignStaffContext } from '../types/enrollment';

interface AssignStaffWeekCalendarProps {
  context: AssignStaffContext;
  assignmentDate: string;
  upcomingSessions: Tables<'sessions'>[];
  staffId?: string;
  staff?: Tables<'staff'>;
  selectedClasses?: ClassWithExpandedSubject[];
  classData?: Tables<'classes'>;
  classSubject?: Tables<'subjects'>;
  classStaff?: Tables<'staff'>[];
  selectedStaff?: Tables<'staff'>[];
}

function isInStaffingPreview(start: Date, assignmentDate: string, now: Date) {
  return assignmentDate === adelaideCalendarDate(now)
    ? start >= now
    : assignmentDate !== '' && adelaideCalendarDate(start) >= assignmentDate;
}

export function AssignStaffWeekCalendar({
  context,
  assignmentDate,
  upcomingSessions,
  staffId,
  staff: _staff,
  selectedClasses,
  classData,
  classSubject,
  classStaff = [],
  selectedStaff = [],
}: AssignStaffWeekCalendarProps) {
  const assignmentDateObj = useMemo(() => {
    return assignmentDate ? new Date(`${assignmentDate}T12:00:00`) : new Date();
  }, [assignmentDate]);

  const [weekAnchor, setWeekAnchor] = useState<Date>(assignmentDateObj);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    setWeekAnchor(assignmentDateObj);
  }, [assignmentDateObj]);

  const weekStart = useMemo(() => startOfWeek(weekAnchor, { weekStartsOn: 1 }), [weekAnchor]);
  const weekEnd = useMemo(() => endOfWeek(weekAnchor, { weekStartsOn: 1 }), [weekAnchor]);

  const rangeStartStr = format(weekStart, 'yyyy-MM-dd');
  const rangeEndStr = format(weekEnd, 'yyyy-MM-dd');

  const { data } = useSessionsWithDetails({
    rangeStart: rangeStartStr,
    rangeEnd: rangeEndStr,
    staffId: context === 'staff' ? staffId : undefined,
    classId: context === 'class' ? classData?.id : undefined,
    includeInactive: false,
  });

  useEffect(() => {
    const starts = [...(data?.sessions ?? []), ...upcomingSessions];
    const nowMs = now.getTime();
    const nextChange = starts.reduce((delay, session) => {
      const startsAt = Date.parse(session.start_at ?? '');
      return startsAt > nowMs ? Math.min(delay, startsAt - nowMs + 1) : delay;
    }, 60_000);
    const timer = window.setTimeout(() => setNow(new Date()), Math.max(0, nowMs + nextChange - Date.now()));
    return () => window.clearTimeout(timer);
  }, [data?.sessions, now, upcomingSessions]);

  const allSessions = useMemo(() => {
    const existing = (data?.sessions as Tables<'sessions'>[] | undefined) ?? [];
    const sessions = existing.map((session) => ({ ...session, isPotential: false }));
    if (context === 'staff' && assignmentDate) {
      const existingIds = new Set(existing.map((session) => session.id));
      for (const session of upcomingSessions) {
        if (!session.start_at || existingIds.has(session.id)) continue;
        const start = new Date(session.start_at);
        const date = adelaideCalendarDate(start);
        if (date >= rangeStartStr && date <= rangeEndStr && isInStaffingPreview(start, assignmentDate, now)) {
          sessions.push({ ...session, isPotential: true });
        }
      }
    }
    return sessions;
  }, [data?.sessions, context, assignmentDate, upcomingSessions, rangeStartStr, rangeEndStr, now]);

  const { firstHour: startHour, slots } = useMemo(
    () => sessionCalendarHours(allSessions),
    [allSessions],
  );

  const slotHeight = 75;
  const headerHeight = 40;

  const getDaySessions = (d: Date) => {
    return allSessions.filter((s) => {
      if (!s.start_at) return false;
      return adelaideCalendarDate(new Date(s.start_at)) === format(d, 'yyyy-MM-dd');
    });
  };

  const minutesFromStart = (isoString: string) => {
    const minutes = adelaideTimeToMinutes(isoString);
    return minutes - startHour * 60;
  };

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const todayDayIndex = days.findIndex((d) => isSameDay(d, now));
  const currentMinutesFromStart = now.getHours() * 60 + now.getMinutes() - startHour * 60;
  const showTodayIndicator =
    todayDayIndex >= 0 &&
    currentMinutesFromStart >= 0 &&
    currentMinutesFromStart < slots.length * slotHeight;

  const dimmedStaffIds = useMemo(() => {
    if (context === 'class' && classStaff?.length) {
      return new Set(classStaff.map((s) => s.id));
    }
    return undefined;
  }, [context, classStaff]);

  if ((context === 'staff' && !staffId) || (context === 'class' && !classData)) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">
          {context === 'staff' ? 'Staff calendar' : 'Class calendar'}
        </h3>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setWeekAnchor(addDays(weekAnchor, -7))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWeekAnchor(new Date())}>
            Today
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWeekAnchor(addDays(weekAnchor, 7))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto relative border rounded-lg">
        <div
          className="grid gap-0 relative bg-background"
          style={{
            gridTemplateColumns: `minmax(80px, 100px) repeat(7, minmax(150px, 1fr))`,
            height: `${headerHeight + slots.length * slotHeight}px`,
          }}
        >
          <div className="sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-xs h-[40px] flex items-center justify-center">
            Time
          </div>
          {days.map((d) => {
            const isToday = isSameDay(d, now);
            return (
              <div
                key={d.toISOString()}
                className={cn(
                  'sticky top-0 z-20 p-2 text-center font-medium bg-background border-b border-r text-sm h-[40px] flex items-center justify-center',
                  isToday && 'bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300'
                )}
              >
                {format(d, 'EEE dd MMM')}
              </div>
            );
          })}

          {slots.map((hour, idx) => (
            <div key={hour} className="contents">
              <div className="sticky left-0 z-10 p-2 text-sm bg-muted/30 border-b border-r text-center font-medium h-[75px] flex items-center justify-center">
                {format(new Date(2000, 0, 1, hour, 0), 'h a')}
              </div>
              {days.map((d) => {
                const isToday = isSameDay(d, now);
                return (
                  <div
                    key={`${d.toISOString()}-${hour}`}
                    className={cn(
                      'relative border-b border-r h-[75px]',
                      isToday ? 'bg-blue-50/30 dark:bg-blue-900/10' : 'bg-background'
                    )}
                  >
                    {idx === 0 && (
                      <div
                        className="absolute inset-0"
                        style={{ height: `${slots.length * slotHeight}px` }}
                      >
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
                          type SessionForDay = typeof allSessions[number];
                          const daySessions = getDaySessions(d)
                            .filter(
                              (s): s is SessionForDay & { start_at: string; end_at: string } =>
                                s.start_at != null && s.end_at != null
                            )
                            .sort(
                              (a, b) =>
                                new Date(a.start_at).getTime() - new Date(b.start_at).getTime()
                            );

                          const blocks: React.JSX.Element[] = [];
                          daySessions.forEach((s) => {
                            const isPotential = s.isPotential;
                            const sStartMinutes = adelaideTimeToMinutes(s.start_at);
                            const sEndMinutes = adelaideTimeToMinutes(s.end_at);
                            const top = Math.max(
                              0,
                              (minutesFromStart(s.start_at) / 60) * slotHeight
                            );
                            const height = Math.max(
                              30,
                              ((sEndMinutes - sStartMinutes) / 60) * slotHeight
                            );
                            const cardHeight = Math.max(height, 45);
                            const cardWidth = 180;

                            const shouldReduceOpacity =
                              context === 'staff' ? !isPotential : false;

                            const selectedClass = selectedClasses?.find((candidate) => candidate.id === s.class_id);
                            const cls = data?.classesById?.[s.class_id ?? ''] ?? selectedClass;
                            const subjectId = s.subject_id ?? cls?.subject_id;
                            const subj = (subjectId ? data?.subjectsById?.[subjectId] : undefined) ??
                              selectedClass?.subject ?? classSubject;

                            let sessionStaff: Array<Tables<'staff'> & { planned_absence?: boolean; is_swapped_in?: boolean }> =
                              (data?.sessionStaff?.[s.id] as Array<Tables<'staff'> & { planned_absence?: boolean; is_swapped_in?: boolean }>) || [];

                            const isAfterAssignment = isInStaffingPreview(new Date(s.start_at), assignmentDate, now);

                            if (context === 'class' && selectedStaff?.length && isAfterAssignment) {
                              const existingIds = new Set(sessionStaff.map((st) => st.id));
                              const toAdd = selectedStaff.filter((st) => !existingIds.has(st.id));
                              sessionStaff = [
                                ...sessionStaff,
                                ...toAdd.map((st) => ({
                                  ...st,
                                  planned_absence: false,
                                  is_swapped_in: false,
                                })),
                              ];
                            }

                            if (isPotential && selectedClass?.staff) {
                              sessionStaff = selectedClass.staff.map((st) => ({
                                ...st,
                                planned_absence: false,
                                is_swapped_in: false,
                              }));
                            }

                            const sessionStudents =
                              (data?.sessionStudents?.[s.id] as Array<Tables<'students'> & { planned_absence?: boolean; is_extra?: boolean }>) || [];

                            blocks.push(
                              <div
                                key={s.id}
                                className={cn('absolute', shouldReduceOpacity && 'opacity-50')}
                                style={{
                                  top: `${top}px`,
                                  height: `${cardHeight}px`,
                                  left: '2.5%',
                                  width: '95%',
                                  zIndex: isPotential ? 20 : 10,
                                  minHeight: '45px',
                                }}
                              >
                                <SessionsCard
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
                                  dimmedStaffIds={dimmedStaffIds}
                                />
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
    </div>
  );
}

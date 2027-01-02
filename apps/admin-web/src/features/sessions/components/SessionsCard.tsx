'use client';

import { Button, CalendarEventTimes, Popover, PopoverContent, PopoverTrigger, type CalendarTimezones } from '@altitutor/ui';

import { EntityActionChip } from '@/shared/components/EntityActionChip';
import { openEntityReference } from '@/shared/utils/entityReference';

import { CalendarDetailsTooltip, type CalendarStudent, type CalendarStaff } from '@/shared/components/CalendarDetailsTooltip';
import React, { useState, useEffect, useRef } from 'react';
import { format } from 'date-fns';
import { MoreHorizontal, Users } from 'lucide-react';
import { EntityReferencePreview } from '@/features/entity-references/components/EntityReferenceHovers';
import { entityReferenceDragProps, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@altitutor/ui';
import type { Tables } from '@altitutor/shared';
import { formatTime, formatDate } from '@/shared/utils/datetime';
import { getSubjectColorHex, getIconStrokeColor, formatSessionType, cn, clickableCardInteractiveCn } from '@/shared/utils';
import { isStudentAbsentInCalendar } from '../utils/attendanceDerivation';
import { useElementSize } from '@/shared/hooks/useElementSize';

// Helper function to get initials from a name
function getInitials(firstName: string, lastName: string): string {
  const first = firstName?.[0] || '';
  const last = lastName?.[0] || '';
  return `${first}${last}`.toUpperCase();
}

function CalendarSubjectTitle({ longName, shortName }: { longName: string; shortName?: string }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [useShortName, setUseShortName] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const update = () => setUseShortName(Boolean(shortName && container.clientWidth > 0 && measure.scrollWidth > container.clientWidth));
    const observer = new ResizeObserver(update);
    observer.observe(container);
    update();
    return () => observer.disconnect();
  }, [longName, shortName]);

  return <span ref={containerRef} className="relative min-w-0 flex-1 truncate text-xs font-semibold" title={longName}>
    <span ref={measureRef} aria-hidden className="pointer-events-none invisible absolute whitespace-nowrap">{longName}</span>
    {useShortName ? shortName : longName}
  </span>;
}


function CalendarSessionActions({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" type="button" aria-label="Session actions"
          className="size-7 shrink-0 rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
          onFocus={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}>
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8}
        className="max-h-[min(70dvh,28rem)] w-72 max-w-[calc(100dvw-16px)] overflow-y-auto p-1"
        onFocus={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}>
        <EntityReferencePreview type="session" id={id} fallbackTitle={title}
          actionsOnly onActivate={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

interface SessionsCardProps {
  hasTutorLog?: boolean;
  details?: { classData?: Tables<'classes'>; subject?: Tables<'subjects'>; students: CalendarStudent[]; staff: CalendarStaff[] };
  session: Pick<Tables<'sessions'>, 'id'> &
    Partial<Pick<Tables<'sessions'>, 'long_name' | 'short_name' | 'start_at' | 'end_at' | 'status'>> &
    { type?: string | null };
  classData?: Tables<'classes'>;
  subject?: Tables<'subjects'>;
  staff?: Array<Tables<'staff'> & CalendarStaff>;
  students?: Array<Tables<'students'> & CalendarStudent>;
  onClick?: () => void;
  actions?: React.ReactNode;
  /** Override the title (e.g. session/class name in the absence reschedule picker). */
  title?: string;
  
  // Visual states
  isSelecting?: boolean;
  isSelected?: boolean;
  compact?: boolean; // Compact mode for calendar views
  timezones?: CalendarTimezones;
  isCalendarView?: boolean; // If true, subtitle shows only room (no date/time)
  // Smart sizing props
  cardHeight?: number; // Height in pixels
  cardWidth?: number; // Width in pixels
  // Opacity control for enrollment calendar
  dimmedStudentIds?: Set<string>; // Student IDs that should have reduced opacity
  dimmedStaffIds?: Set<string>; // Staff IDs that should have reduced opacity
}

export function SessionsCard({
  session,
  hasTutorLog = false,
  classData,
  subject,
  staff: suppliedStaff,
  students: suppliedStudents,
  onClick,
  actions,
  details,
  title,
  isSelecting = false,
  isSelected = false,
  compact: forceCompact = false,
  timezones,
  isCalendarView = false,
  cardHeight,
  cardWidth,
  dimmedStudentIds,
  dimmedStaffIds,
}: SessionsCardProps) {
  const students = suppliedStudents ?? [];
  const studentRoster = details?.students ?? suppliedStudents;
  const staff = suppliedStaff ?? [];
  const staffRoster = details?.staff ?? suppliedStaff;

  // Measure actual card dimensions using ResizeObserver
  const [cardRef, cardSize] = useElementSize<HTMLDivElement>();
  
  // Use actual measured size if available, otherwise fall back to props
  const actualWidth = cardSize.width > 0 ? cardSize.width : (cardWidth ?? Infinity);
  const actualHeight = cardSize.height > 0 ? cardSize.height : (cardHeight ?? Infinity);
  
  // Progressive responsive breakpoints with hysteresis to prevent flickering:
  // Use different thresholds for showing vs hiding (add buffer to prevent oscillation)
  // 1. Icon disappears first: width < 210px OR height < 65px (higher threshold to hide)
  //    Icon appears: width >= 200px AND height >= 60px (lower threshold to show)
  const showIcon = !forceCompact && actualWidth >= 200 && actualHeight >= 60;
  // Use state to prevent flickering - once hidden, require more space to show again
  const [iconVisible, setIconVisible] = useState(showIcon);
  useEffect(() => {
    if (showIcon && actualWidth >= 210 && actualHeight >= 65) {
      setIconVisible(true);
    } else if (!showIcon || actualWidth < 200 || actualHeight < 60) {
      setIconVisible(false);
    }
  }, [showIcon, actualWidth, actualHeight]);
  
  // 2. Labels removed - never show "Tutor:" or "Student:" labels
  
  // 3. Subtitle always shown but truncated (never disappears)
  // Always show subtitle, just truncate it
  
  // 4. Names truncate to initials: width < 150px OR too many people
  const showFullNames = !forceCompact && actualWidth >= 150 && students.length <= 4 && staff.length <= 3;
  
  // Determine if we should use compact mode overall
  const shouldUseCompact = forceCompact || !iconVisible;
  
  const subjectDisplay = title ?? (isCalendarView
    ? subject?.long_name?.trim() || subject?.name?.trim() || subject?.short_name?.trim() || formatSessionType(session.type)
    : subject?.name?.trim() || subject?.long_name?.trim() || subject?.short_name?.trim() || formatSessionType(session.type));
  const persistedSession = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(session.id);
  const referenceDrag = !isSelecting && persistedSession
    ? { type: "session", id: session.id, label: title || session.short_name || session.long_name || subjectDisplay }
    : undefined;
  const sessionDate = session.start_at ? new Date(session.start_at) : null;
  const dateDisplay = sessionDate ? formatDate(sessionDate) : '';
  const timeRange = session.start_at && session.end_at
    ? `${formatTime(new Date(session.start_at).toTimeString().slice(0, 5))} - ${formatTime(new Date(session.end_at).toTimeString().slice(0, 5))}`
    : '';
  
  // Get subject color for the card (border and icon only)
  const subjectColorHex = getSubjectColorHex(subject);
  const defaultBorderClass = !subjectColorHex ? 'border-gray-200 dark:border-gray-700' : '';
  
  // Icon background color (use subject color)
  const iconBackgroundColor = subjectColorHex 
    ? { backgroundColor: subjectColorHex }
    : undefined;
  
  // Icon stroke color (adapts to background luminance)
  const iconStrokeColor = getIconStrokeColor(subjectColorHex);

  return (
    <CalendarDetailsTooltip referenceDrag={referenceDrag} subject={details?.subject ?? subject} sessionType={session.type} openEntity={persistedSession ? {href:`/sessions/${session.id}`,label:"Open session"} : undefined} enabled={isCalendarView} title={title ?? (session.long_name?.trim() || session.short_name?.trim() || subjectDisplay)} subtitle={timezones && session.start_at && session.end_at ? <CalendarEventTimes start={session.start_at} end={session.end_at} timezones={timezones} showDate /> : <><span>{sessionDate ? format(sessionDate,'EEE d MMM') : ''}</span><span>{timeRange}</span></>} status={session.status} students={studentRoster} staff={staffRoster ?? staff} hasTutorLog={hasTutorLog} attendance>
    <div
      ref={cardRef}
      {...(!isCalendarView && referenceDrag && entityReferenceDragProps(referenceDrag))}
      className={cn(
        'group relative border rounded-lg transition-all h-full w-full overflow-hidden bg-card',
        isCalendarView && timezones ? 'px-1.5 py-0.5' : shouldUseCompact ? 'p-1.5' : 'p-3',
        defaultBorderClass,
        isSelecting
          ? isSelected
            ? 'bg-primary/5 border-primary'
            : 'cursor-pointer'
          : onClick
          ? 'cursor-pointer'
          : '',
        (isSelecting || onClick) && !isSelected && clickableCardInteractiveCn
      )}
      style={{
        ...(subjectColorHex ? { borderColor: subjectColorHex } : {})
      }}
      onClick={isSelecting || onClick ? onClick : undefined}
    >
      <div className={cn('flex items-start', shouldUseCompact ? 'gap-1.5' : 'gap-3')}>
        {iconVisible && (
          <div className="flex-shrink-0">
            <div 
              className={cn(
                'h-10 w-10 rounded-lg flex items-center justify-center',
                iconBackgroundColor ? '' : 'bg-muted text-muted-foreground'
              )}
              style={iconBackgroundColor}
            >
              <Users 
                className="h-5 w-5" 
                style={iconBackgroundColor ? { stroke: iconStrokeColor } : undefined}
              />
            </div>
          </div>
        )}
        
        <div className="flex-1 min-w-0 overflow-hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0 overflow-hidden">
              <div className="flex items-center gap-2 min-w-0">
                {isCalendarView ? (
                  <CalendarSubjectTitle longName={subjectDisplay} shortName={!title ? subject?.short_name?.trim() : undefined} />
                ) : shouldUseCompact ? (
                  <span className={cn('font-semibold truncate', 'text-xs')}>
                    {subjectDisplay}
                  </span>
                ) : (
                  <TooltipProvider delayDuration={100}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className={cn('font-semibold truncate', 'text-sm')} title={subjectDisplay}>
                          {subjectDisplay}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{subjectDisplay}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
                {actions}
                {!isSelecting && persistedSession && isCalendarView && (
                  <CalendarSessionActions id={session.id} title={session.short_name || session.long_name || subjectDisplay} />
                )}
                {!isSelecting && persistedSession && !isCalendarView && !actions && (
                  <EntityActionChip iconOnly entityType="session" entityId={session.id} label={session.short_name || session.long_name || 'Session'} onClick={() => openEntityReference('session', session.id)} />
                )}
                {!shouldUseCompact && classData?.level && (
                  <span className="text-xs text-muted-foreground">• {classData.level}</span>
                )}
              </div>
              {isCalendarView && timezones && session.start_at && session.end_at ? (
                <CalendarEventTimes start={session.start_at} end={session.end_at} timezones={timezones} />
              ) : (
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {staffRoster && <span className="mr-2 tabular-nums">{staffRoster.length} staff</span>}
                  {isCalendarView ? (
                    classData?.room ? `Room: ${classData.room}` : ''
                  ) : (
                    <>
                      {timeRange && (
                        <>
                          {dateDisplay ? `${dateDisplay} ` : ''}{timeRange}
                          {classData?.room && ` • Room: ${classData.room}`}
                        </>
                      )}
                    </>
                  )}
                </p>
              )}
            </div>
          </div>
          
          {/* Staff */}
          {staff.length > 0 && (
            <div className={cn('flex items-center gap-2 flex-wrap', shouldUseCompact ? 'mt-1' : 'mt-2')}>
              <div className="flex flex-wrap gap-1">
                {staff.map((staffMember) => {
                  const fullName = `${staffMember.first_name} ${staffMember.last_name}`;
                  const display = !showFullNames ? getInitials(staffMember.first_name, staffMember.last_name) : fullName;
                  
                  // Determine status for tooltip
                  const status = staffMember.planned_absence 
                    ? 'Planned Absence' 
                    : staffMember.is_swapped_in 
                    ? 'Swapped In' 
                    : 'Attending';
                  
                  const absent = isCalendarView && (
                    hasTutorLog ? staffMember.actual_attended !== true : staffMember.planned_absence
                  );
                  const isDimmed = dimmedStaffIds?.has(staffMember.id) || absent;
                  const badge = (
                    <span
                      key={staffMember.id}
                      className={cn(
                        'rounded',
                        shouldUseCompact 
                          ? 'text-[10px] px-1 py-0.5' 
                          : 'text-xs px-2 py-0.5',
                        isDimmed && 'opacity-50',
                        absent ? 'bg-muted text-muted-foreground' : staffMember.planned_absence
                          ? 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'
                          : staffMember.is_swapped_in
                          ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300'
                          : 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300'
                      )}
                    >
                      {display}
                    </span>
                  );
                  
                  // Calendar cards expose all details in the parent tooltip.
                  return isCalendarView ? badge : (
                    <TooltipProvider key={staffMember.id} delayDuration={100}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          {badge}
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{fullName} - {status}</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                })}
              </div>
            </div>
          )}
          
          {/* Students */}
          {students.length > 0 && (
            <div className={cn('flex items-center gap-2 flex-wrap', shouldUseCompact ? 'mt-1' : 'mt-2')}>
              <div className="flex flex-wrap gap-1">
                {students.map((student) => {
                  const fullName = `${student.first_name} ${student.last_name}`;
                  const display = !showFullNames ? getInitials(student.first_name, student.last_name) : fullName;
                  
                  // Determine status for tooltip
                  // Check if this is an unplanned student (no sessions_students_id)
                  // Unplanned students are those who attended (in tutor log) but weren't in sessions_students
                  // They have is_extra: true and sessions_students_id is null/undefined
                  const isUnplanned = student.is_extra && (student.sessions_students_id === null || student.sessions_students_id === undefined);
                  // RPC bug: marks unplanned students with planned_absence: true, but they should be unplanned
                  const isUnplannedFromRPC = student.is_extra && student.planned_absence && (student.sessions_students_id === null || student.sessions_students_id === undefined);
                  
                  const status = isUnplanned || isUnplannedFromRPC
                    ? 'Unplanned'
                    : student.planned_absence && !student.is_extra
                    ? 'Planned Absence' 
                    : student.is_extra && !isUnplanned && !isUnplannedFromRPC
                    ? 'Attending (extra)' 
                    : 'Attending';
                  
                  const absent = isCalendarView && isStudentAbsentInCalendar(student, hasTutorLog);
                  const isDimmed = dimmedStudentIds?.has(student.id) || absent;
                  const badge = (
                    <span
                      key={student.id}
                      className={cn(
                        'rounded',
                        shouldUseCompact 
                          ? 'text-[10px] px-1 py-0.5' 
                          : 'text-xs px-2 py-0.5',
                        isDimmed && 'opacity-50',
                        // Show red for unplanned students and planned absences
                        absent ? 'bg-muted text-muted-foreground' : (isUnplanned || isUnplannedFromRPC) || (student.planned_absence && !student.is_extra)
                          ? 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'
                          : student.is_extra && !isUnplanned && !isUnplannedFromRPC
                          ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300'
                          : 'bg-muted'
                      )}
                    >
                      {display}
                    </span>
                  );
                  
                  // Calendar cards expose all details in the parent tooltip.
                  return isCalendarView ? badge : (
                    <TooltipProvider key={student.id} delayDuration={100}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          {badge}
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{fullName} - {status}</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    </CalendarDetailsTooltip>
  );
}

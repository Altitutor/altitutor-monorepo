'use client';

import { CalendarDetailsTooltip, type CalendarStudent, type CalendarStaff } from '@/shared/components/CalendarDetailsTooltip';
import { RecordNavigationMenuItem } from "@/shared/components/RecordNavigationMenuItem";
import { openEntityReference } from '@/shared/utils/entityReference';
import { StudentCount } from '@/shared/components/StudentCount';
import React, { useState, useEffect } from 'react';
import { Users, Calendar, Clock, MoreVertical } from 'lucide-react';
import { entityReferenceDragProps, Badge } from '@altitutor/ui';
import { Button } from '@altitutor/ui';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@altitutor/ui';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@altitutor/ui';
import type { Tables, ClassWithExpandedSubject } from '@altitutor/shared';
import type { ClassEnrollmentWithAudit } from '@altitutor/shared';
import { formatTime, getDayOfWeek, formatEnrollmentPeriod } from '@/shared/utils/datetime';
import { clickableCardInteractiveCn, getSubjectColorHex, getIconStrokeColor, cn } from '@/shared/utils';
import { useElementSize } from '@/shared/hooks/useElementSize';

// Helper function to get initials from a name
function getInitials(firstName: string, lastName: string): string {
  const first = firstName?.[0] || '';
  const last = lastName?.[0] || '';
  return `${first}${last}`.toUpperCase();
}


interface ClassCardProps {
  details?: { subject?: Tables<'subjects'>; students: CalendarStudent[]; staff: CalendarStaff[] };
  class: Tables<'classes'> | ClassWithExpandedSubject;
  subject?: Tables<'subjects'> | null;
  staff: Tables<'staff'>[];
  students?: (Tables<'students'> & CalendarStudent)[];
  onClick?: () => void;
  
  // Optional enrollment context (when displayed in a student context)
  enrollment?: ClassEnrollmentWithAudit;
  onChangeClass?: () => void;
  onUnenroll?: () => void;
  onCancelEnrolment?: () => void;
  onSendUnenrollmentLink?: () => void;
  onUnassign?: () => void;
  
  // Visual states
  isSelecting?: boolean;
  isSelected?: boolean;
  compact?: boolean; // Compact mode for calendar views
  isCalendarView?: boolean; // If true, subtitle shows only room (no date/time)
  hideActions?: boolean; // If true, hide the action menu button
  greyedOut?: boolean; // Previous / inactive enrollment
  // Smart sizing props
  cardHeight?: number; // Height in pixels
  cardWidth?: number; // Width in pixels
}

export function ClassCard({
  class: classData,
  subject,
  staff,
  students: suppliedStudents,
  onClick,
  details,
  enrollment,
  onChangeClass,
  onUnenroll,
  onCancelEnrolment,
  onSendUnenrollmentLink,
  onUnassign,
  isSelecting = false,
  isSelected = false,
  compact: forceCompact = false,
  isCalendarView = false,
  hideActions = false,
  greyedOut = false,
  cardHeight,
  cardWidth
}: ClassCardProps) {
  const students = suppliedStudents ?? [];
  const studentRoster = details?.students ?? students;
  const staffRoster = details?.staff ?? staff;

  // Measure actual card dimensions using ResizeObserver
  const [, cardSize] = useElementSize<HTMLDivElement>();
  
  // Use actual measured size if available, otherwise fall back to props
  const actualWidth = cardSize.width > 0 ? cardSize.width : (cardWidth ?? Infinity);
  const actualHeight = cardSize.height > 0 ? cardSize.height : (cardHeight ?? Infinity);
  
  const preferExpanded = !isCalendarView && !forceCompact;
  // Progressive responsive breakpoints with hysteresis to prevent flickering:
  // Use different thresholds for showing vs hiding (add buffer to prevent oscillation)
  // 1. Icon disappears first: width < 210px OR height < 65px (higher threshold to hide)
  //    Icon appears: width >= 200px AND height >= 60px (lower threshold to show)
  const showIcon = preferExpanded || (!forceCompact && actualWidth >= 200 && actualHeight >= 60);
  // Use state to prevent flickering - once hidden, require more space to show again
  const [iconVisible, setIconVisible] = useState(showIcon);
  useEffect(() => {
    if (preferExpanded) {
      setIconVisible(true);
      return;
    }
    if (showIcon && actualWidth >= 210 && actualHeight >= 65) {
      setIconVisible(true);
    } else if (!showIcon || actualWidth < 200 || actualHeight < 60) {
      setIconVisible(false);
    }
  }, [preferExpanded, showIcon, actualWidth, actualHeight]);
  
  // 2. Labels removed - never show "Tutor:" or "Student:" labels
  
  // 3. Subtitle always shown but truncated (never disappears)
  
  // 4. Names truncate to initials in calendar cells; card view wraps full names
  const showFullNames = preferExpanded || (!forceCompact && actualWidth >= 150 && students.length <= 4 && staff.length <= 3);
  
  // List/card view prefers the expanded layout so names can wrap.
  // Calendar view still sizes itself from the measured cell.
  const shouldUseCompact = !preferExpanded && (forceCompact || !iconVisible);
  const subjectDisplay = shouldUseCompact && subject 
    ? (subject?.short_name ?? subject?.long_name ?? subject?.name ?? '') 
    : subject 
      ? (subject?.long_name ?? '') 
      : '-';
  const schedule = classData.schedule_summary_short || `${getDayOfWeek(classData.day_of_week)} ${formatTime(classData.start_time)} - ${formatTime(classData.end_time)}`;
  const isFutureEnrollment = enrollment?.enrolled_at && new Date(enrollment.enrolled_at) > new Date();
  const hasMenuActions = !hideActions && !isSelecting && (/^[0-9a-f-]{36}$/i.test(classData.id) || onChangeClass || onUnenroll || onCancelEnrolment || onSendUnenrollmentLink || onUnassign);
  
  // Get subject color for the card (border and icon only)
  const subjectColorHex = getSubjectColorHex(subject);
  const defaultBorderClass = !subjectColorHex ? 'border-gray-200 dark:border-gray-700' : '';
  
  // Icon background color (use subject color)
  const iconBackgroundColor = subjectColorHex 
    ? { backgroundColor: subjectColorHex }
    : undefined;
  
  // Icon stroke color (adapts to background luminance)
  const iconStrokeColor = getIconStrokeColor(subjectColorHex);

  const referenceDrag = { type: "class", id: classData.id, label: classData.short_name || classData.long_name || subjectDisplay };

  return (
    <CalendarDetailsTooltip referenceDrag={referenceDrag} subject={details?.subject ?? subject ?? undefined} openEntity={{href:`/classes/${classData.id}`,label:"Open class"}} enabled={isCalendarView} title={classData.long_name?.trim() || classData.short_name?.trim() || subjectDisplay} subtitle={<><span>{getDayOfWeek(classData.day_of_week)}</span><span>{formatTime(classData.start_time)} - {formatTime(classData.end_time)}</span></>} status={classData.status} students={studentRoster} staff={staffRoster}>
    <div
      {...(!isCalendarView && entityReferenceDragProps(referenceDrag))}
      data-shortcut-record={Boolean(hasMenuActions) || undefined}
      className={cn(
        'relative border rounded-lg transition-colors w-full bg-card',
        isCalendarView ? 'h-full overflow-hidden' : 'h-auto',
        shouldUseCompact ? 'p-1.5' : 'p-3',
        defaultBorderClass,
        greyedOut && 'bg-muted/40 opacity-60',
        isSelecting
          ? isSelected
            ? 'bg-primary/10 border-primary border-2'
            : 'cursor-pointer'
          : onClick
            ? 'cursor-pointer'
            : '',
        (isSelecting || onClick) && !isSelected && clickableCardInteractiveCn,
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
        
        <div className={cn('flex-1 min-w-0', isCalendarView && 'overflow-hidden')}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0 overflow-hidden">
              <div className="flex items-center gap-2 min-w-0">
                {shouldUseCompact || isCalendarView ? (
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
                <StudentCount count={studentRoster?.length} />
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {staffRoster.length} staff
                </span>
                {!shouldUseCompact && classData.level && (
                  <span className="text-xs text-muted-foreground">• {classData.level}</span>
                )}
              </div>
              <p className={cn(
                'text-xs text-muted-foreground mt-1',
                shouldUseCompact ? 'break-words' : 'truncate'
              )}>
                {isCalendarView ? (
                  classData.room ? `Room: ${classData.room}` : ''
                ) : (
                  <>
                    {schedule}
                    {classData.room && ` • Room: ${classData.room}`}
                  </>
                )}
              </p>
            </div>
            
            {hasMenuActions && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button 
                    variant="outline" 
                    size="icon" 
                    className="h-8 w-8 flex-shrink-0"
                    data-shortcut-menu aria-keyshortcuts="M" aria-label="Class actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onClick={event => event.stopPropagation()}>
                  <RecordNavigationMenuItem type="class" id={classData.id} onOpen={() => openEntityReference('class', classData.id)}>Open class</RecordNavigationMenuItem>
                  {onChangeClass && (
                    <DropdownMenuItem onClick={(e) => {
                      e.stopPropagation();
                      onChangeClass();
                    }}>
                      Change Class
                    </DropdownMenuItem>
                  )}
                  {onCancelEnrolment && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={(event) => {
                        event.stopPropagation();
                        onCancelEnrolment();
                      }}
                    >
                      Cancel enrolment
                    </DropdownMenuItem>
                  )}
                  {!onCancelEnrolment && (onUnenroll || onSendUnenrollmentLink) && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger onClick={(event) => event.stopPropagation()}>Unenroll Student</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {onUnenroll ? <DropdownMenuItem onClick={(event) => { event.stopPropagation(); onUnenroll(); }}>Unenroll manually</DropdownMenuItem> : null}
                        {onSendUnenrollmentLink ? <DropdownMenuItem onClick={(event) => { event.stopPropagation(); onSendUnenrollmentLink(); }}>Send student unenrolment link</DropdownMenuItem> : null}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  {onUnassign && (
                    <DropdownMenuItem onClick={(e) => {
                      e.stopPropagation();
                      onUnassign();
                    }}>
                      Unassign from class
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          
          {/* Staff */}
          {staff.length > 0 && (
            <div className={cn('flex items-center gap-2 flex-wrap min-w-0', shouldUseCompact ? 'mt-1' : 'mt-2')}>
              <div className="flex flex-wrap gap-1 min-w-0">
                {staff.map((staffMember) => {
                  const fullName = `${staffMember.first_name} ${staffMember.last_name}`;
                  const display = !showFullNames ? getInitials(staffMember.first_name, staffMember.last_name) : fullName;
                  
                  const badge = (
                    <span
                      key={staffMember.id}
                      className={cn(
                        'rounded',
                        shouldUseCompact 
                          ? 'text-[10px] px-1 py-0.5' 
                          : 'text-xs px-2 py-0.5',
                        'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300'
                      )}
                    >
                      {display}
                    </span>
                  );
                  
                  if (!showFullNames && !isCalendarView) {
                    return (
                      <TooltipProvider key={staffMember.id} delayDuration={100}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            {badge}
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{fullName}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    );
                  }
                  
                  return badge;
                })}
              </div>
            </div>
          )}
          
          {/* Students */}
          {students.length > 0 && (
            <div className={cn('flex items-center gap-2 flex-wrap min-w-0', shouldUseCompact ? 'mt-1' : 'mt-2')}>
              <div className="flex flex-wrap gap-1 min-w-0">
                {students.map((student) => {
                  const fullName = `${student.first_name} ${student.last_name}`;
                  const display = !showFullNames ? getInitials(student.first_name, student.last_name) : fullName;
                  
                  const badge = (
                    <span
                      key={student.id}
                      className={cn(
                        'rounded',
                        shouldUseCompact 
                          ? 'text-[10px] px-1 py-0.5' 
                          : 'text-xs px-2 py-0.5',
                        'bg-muted'
                      )}
                    >
                      {display}
                    </span>
                  );
                  
                  if (!showFullNames && !isCalendarView) {
                    return (
                      <TooltipProvider key={student.id} delayDuration={100}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            {badge}
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>{fullName}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    );
                  }
                  
                  return badge;
                })}
              </div>
            </div>
          )}
          
          {/* Enrollment Info */}
          {enrollment && (
            <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
              <Calendar className="h-3 w-3 shrink-0" />
              <span>
                {formatEnrollmentPeriod(enrollment.enrolled_at, enrollment.unenrolled_at)}
              </span>
              {isFutureEnrollment && (
                <Badge variant="secondary" className="text-xs bg-blue-100 text-blue-800">
                  <Clock className="h-3 w-3 mr-1 inline" />
                  Future
                </Badge>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
    </CalendarDetailsTooltip>
  );
}

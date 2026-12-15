'use client';

import { CalendarEventTimes, type CalendarTimezones } from '@altitutor/ui';

import React, { useState, useEffect } from 'react';
import { Users } from 'lucide-react';
import {
  ClickableCardIcon,
  ClickableCardRevealChevron,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  clickableCardHoverCn,
} from '@altitutor/ui';
import type { Database } from '@altitutor/shared';
import { formatSessionType, cn } from '@/shared/utils';
import { useElementSize } from '@/shared/hooks/useElementSize';
import { PLANNED_ABSENCE_LABEL, PlannedAbsenceBadge } from './PlannedAbsenceBadge';

type StudentSession = Database['public']['Views']['vstudent_session_base']['Row'];

function getInitials(firstName: string, lastName: string): string {
  const first = firstName?.[0] || '';
  const last = lastName?.[0] || '';
  return `${first}${last}`.toUpperCase();
}

interface StaffMember {
  id: string;
  first_name: string;
  last_name: string;
  role?: string;
}

interface StudentMember {
  id: string;
  first_name: string;
  last_name: string;
  year_level?: number;
}

interface StudentSessionsCardProps {
  session: StudentSession;
  staff?: StaffMember[];
  students?: StudentMember[];
  /** When set, prepended inline on the same row as the time (e.g. dashboard cards). */
  dateLabel?: string | null;
  onClick?: () => void;
  timezones?: CalendarTimezones;
  isCalendarView?: boolean;
  cardHeight?: number;
  cardWidth?: number;
  isExtra?: boolean;
  isNotAttending?: boolean;
}

export function StudentSessionsCard({
  session,
  staff = [],
  students = [],
  dateLabel,
  onClick,
  timezones,
  isCalendarView = false,
  cardHeight,
  cardWidth,
  isExtra = false,
  isNotAttending = false,
}: StudentSessionsCardProps) {
  const [cardRef, cardSize] = useElementSize<HTMLDivElement>();

  const actualWidth = cardSize.width > 0 ? cardSize.width : (cardWidth ?? Infinity);
  const actualHeight = cardSize.height > 0 ? cardSize.height : (cardHeight ?? Infinity);

  const showIcon = actualWidth >= 200 && actualHeight >= 60;
  const [iconVisible, setIconVisible] = useState(showIcon);
  useEffect(() => {
    if (showIcon && actualWidth >= 210 && actualHeight >= 65) {
      setIconVisible(true);
    } else if (!showIcon || actualWidth < 200 || actualHeight < 60) {
      setIconVisible(false);
    }
  }, [showIcon, actualWidth, actualHeight]);

  const showFullNames = actualWidth >= 150 && (staff.length + students.length) <= 5;
  const shouldUseCompact = !iconVisible;

  const subjectParts: string[] = [];
  if (session.subject_curriculum) {
    subjectParts.push(session.subject_curriculum);
  }
  const yearLevel = (session as Record<string, unknown>).subject_year_level ?? session.subject_level;
  if (yearLevel !== null && yearLevel !== undefined) {
    subjectParts.push(String(yearLevel));
  }
  if (session.subject_name) {
    subjectParts.push(session.subject_name);
  }
  if ((session as Record<string, unknown>).class_level) {
    subjectParts.push((session as Record<string, unknown>).class_level as string);
  }
  const subjectDisplay = subjectParts.length > 0
    ? subjectParts.join(' ')
    : formatSessionType(session.session_type);

  const subjectDisplayShort = session.subject_name || formatSessionType(session.session_type);

  const timeRange = session.start_at && session.end_at
    ? (() => {
        const startDate = new Date(session.start_at);
        const endDate = new Date(session.end_at);
        const startTime = startDate.toLocaleTimeString('en-AU', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'Australia/Adelaide',
          hour12: true,
        });
        const endTime = endDate.toLocaleTimeString('en-AU', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'Australia/Adelaide',
          hour12: true,
        });
        return `${startTime} - ${endTime}`;
      })()
    : '';

  const defaultBorderClass = 'ring-1 ring-black/[0.06] dark:ring-white/10';

  const plannedAbsence = isCalendarView && session.planned_absence === true;
  const [absenceTooltipOpen, setAbsenceTooltipOpen] = useState(false);
  const absenceDensity = actualWidth >= 116 ? 'full' : actualWidth >= 57 ? 'short' : 'icon';
  const inlineAbsence = plannedAbsence && (absenceDensity === 'icon' || actualHeight < 58);
  const absenceBadge = plannedAbsence ? <PlannedAbsenceBadge density={absenceDensity} /> : null;

  const card = (
    <div
      ref={cardRef}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={cn(
        'relative h-full w-full overflow-hidden rounded-xl border-0 bg-card shadow-[0_6px_24px_rgb(0,0,0,0.05)] transition-all duration-300 ease-out dark:shadow-[0_6px_24px_rgb(0,0,0,0.35)]',
        isCalendarView && timezones ? 'px-1.5 py-0.5' : shouldUseCompact ? 'p-1.5' : 'p-3',
        defaultBorderClass,
        onClick ? cn('group cursor-pointer hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', clickableCardHoverCn) : '',
        isNotAttending && !plannedAbsence && 'opacity-50',
        isExtra && 'ring-2 ring-yellow-400 dark:ring-yellow-500',
      )}
      onClick={onClick}
    >
      <div className={cn('flex items-start', shouldUseCompact ? 'gap-1.5' : 'gap-3')}>
        {iconVisible && (
          <ClickableCardIcon icon={Users} size="sm" className="rounded-lg" />
        )}

        <div className={cn('flex-1 min-w-0', isCalendarView ? 'overflow-visible' : 'overflow-hidden')}>
          <div className="flex items-start justify-between gap-2">
            <div className={cn('flex-1 min-w-0', isCalendarView ? 'overflow-visible' : 'overflow-hidden')}>
              <div className={cn('flex items-center gap-2', isCalendarView && 'flex-wrap')}>
                {plannedAbsence ? (
                  <div className="flex w-full min-w-0 items-start gap-1">
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                      {subjectDisplay}
                    </span>
                    {inlineAbsence && absenceBadge}
                  </div>
                ) : shouldUseCompact && !isCalendarView ? (
                  <span className={cn('font-semibold text-xs', isCalendarView ? 'break-words' : 'truncate')}>
                    {subjectDisplayShort}
                  </span>
                ) : (
                  <TooltipProvider delayDuration={100}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className={cn(
                          'font-semibold',
                          isCalendarView ? 'text-xs break-words' : 'text-sm truncate'
                        )} title={subjectDisplay}>
                          {subjectDisplay}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>{subjectDisplay}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
              </div>
              {isCalendarView && timezones && session.start_at && session.end_at ? (
                <CalendarEventTimes start={session.start_at} end={session.end_at} timezones={timezones} />
              ) : (
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {isCalendarView ? (
                    formatSessionType(session.session_type)
                  ) : (
                    <>
                      {dateLabel ? `${dateLabel} · ` : ''}
                      {timeRange}
                      {formatSessionType(session.session_type) && ` • ${formatSessionType(session.session_type)}`}
                    </>
                  )}
                </p>
              )}
              {absenceBadge && !inlineAbsence && <div className="flex">{absenceBadge}</div>}
            </div>
            {onClick && !shouldUseCompact ? <ClickableCardRevealChevron size="sm" /> : null}
          </div>

          {staff.length > 0 && (
            <div className={cn('flex items-center gap-2 flex-wrap', shouldUseCompact ? 'mt-1' : 'mt-2')}>
              <div className="flex flex-wrap gap-1">
                {staff.map((staffMember) => {
                  const fullName = `${staffMember.first_name} ${staffMember.last_name}`;
                  const display = !showFullNames ? getInitials(staffMember.first_name, staffMember.last_name) : fullName;

                  return (
                    <TooltipProvider key={staffMember.id} delayDuration={100}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            onPointerMove={plannedAbsence ? (event) => event.stopPropagation() : undefined}
                            className={cn(
                              'rounded bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
                              shouldUseCompact
                                ? 'text-[10px] px-1 py-0.5'
                                : 'text-xs px-2 py-0.5'
                            )}
                          >
                            {display}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{fullName}</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  );
                })}
              </div>
            </div>
          )}

          {students.length > 0 && (
            <div className={cn('flex items-center gap-2 flex-wrap', shouldUseCompact ? 'mt-1' : 'mt-2')}>
              <div className="flex flex-wrap gap-1">
                {students.map((student) => {
                  const fullName = `${student.first_name} ${student.last_name}`;
                  const display = !showFullNames ? getInitials(student.first_name, student.last_name) : fullName;

                  return (
                    <TooltipProvider key={student.id} delayDuration={100}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            onPointerMove={plannedAbsence ? (event) => event.stopPropagation() : undefined}
                            className={cn(
                              'rounded bg-muted text-muted-foreground',
                              shouldUseCompact
                                ? 'text-[10px] px-1 py-0.5'
                                : 'text-xs px-2 py-0.5'
                            )}
                          >
                            {display}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{fullName}</p>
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
  );

  if (!isCalendarView || !onClick) return card;

  return (
    <TooltipProvider delayDuration={100}>
      <Tooltip
        open={plannedAbsence && absenceTooltipOpen}
        onOpenChange={plannedAbsence ? setAbsenceTooltipOpen : undefined}
      >
        <TooltipTrigger asChild>{card}</TooltipTrigger>
        {plannedAbsence && <TooltipContent>{subjectDisplay} · {PLANNED_ABSENCE_LABEL}</TooltipContent>}
      </Tooltip>
    </TooltipProvider>
  );
}

'use client';

import { useMemo } from 'react';
import { parseISO } from 'date-fns';
import { schedulingDateKey } from '@altitutor/shared';
import { TimedCalendar, type CalendarTimezones } from '@altitutor/ui';
import { StudentSessionsCard } from '@/shared/components';
import type { StudentSessionWithStaff } from '@/shared/api';

interface BookingConfirmationCalendarProps {
  /** The new session that was booked (to highlight) */
  newSession: {
    start_at: string;
    end_at: string;
    type: string;
    subject_id?: string | null;
    subject?: {
      curriculum?: string | null;
      year_level?: number | null;
      name?: string | null;
      level?: string | null;
    } | null;
    staff?: Array<{
      id: string;
      first_name: string;
      last_name: string;
    }>;
  };
  /** Existing sessions for the day */
  existingSessions?: StudentSessionWithStaff[];
  timezones: CalendarTimezones;
}

export function BookingConfirmationCalendar({
  newSession,
  existingSessions = [],
  timezones,
}: BookingConfirmationCalendarProps) {
  const sessionDate = parseISO(schedulingDateKey(new Date(newSession.start_at), timezones.timezone));
  type SessionItem = StudentSessionWithStaff & { id: string };

  // Combine existing sessions with the new session for display
  const allSessions = useMemo<SessionItem[]>(() => {
    return [
      ...existingSessions.flatMap((session) => session.session_id ? [{ ...session, id: session.session_id }] : []),
      {
        session_id: 'new-session-preview',
        id: 'new-session-preview', // For compatibility
        start_at: newSession.start_at,
        end_at: newSession.end_at,
        session_type: newSession.type as 'DRAFTING' | 'TRIAL_SESSION' | 'SUBSIDY_INTERVIEW' | 'CLASS',
        subject_id: newSession.subject_id,
        class_id: null,
        staff: newSession.staff || [],
        students: [],
        // Add subject details for display (matching vstudent_session_base structure)
        subject_name: newSession.subject?.name || null,
        subject_long_name: newSession.subject?.name || null,
        subject_short_name: newSession.subject?.name || null,
        subject_curriculum: newSession.subject?.curriculum || null,
        subject_level: newSession.subject?.level || null,
        subject_year_level: newSession.subject?.year_level || null,
        subject_discipline: null,
        subject_color: null,
        session_student_id: null,
        planned_absence: false,
        planned_absence_logged_at: null,
        is_rescheduled: false,
        rescheduled_at: null,
        is_credited: false,
        credited_at: null,
        day_of_week: null,
        start_time: null,
        end_time: null,
        room: null,
        class_level: null,
        class_status: null,
        session_created_at: new Date().toISOString(),
        session_updated_at: new Date().toISOString(),
      } as StudentSessionWithStaff & { id: string },
    ];
  }, [existingSessions, newSession]);

  const events = allSessions.flatMap((session) => session.start_at && session.end_at
    ? [{ id: session.id, startAt: session.start_at, endAt: session.end_at, value: session }]
    : []);

  return (
    <div className="flex-1 rounded-lg border">
      <TimedCalendar
        dates={[sessionDate]}
        events={events}
        timezone={timezones.timezone}
        renderEvent={(session, { height, width }) => (
          <StudentSessionsCard
            session={session}
            staff={session.staff || []}
            students={session.students || []}
            timezones={timezones}
            isCalendarView
            cardHeight={height}
            cardWidth={width}
          />
        )}
      />
    </div>
  );
}

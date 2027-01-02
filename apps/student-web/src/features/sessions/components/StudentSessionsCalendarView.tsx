"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, startOfWeek, endOfWeek, format, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useStudentSessions } from "../hooks/useSessions";
import { StudentInterviewCalendar } from "@/features/interviews/components/student-interview-calendar";
import { SessionModal } from "./SessionModal";
import { schedulingDateKey } from "@altitutor/shared";
import { Button, useCalendarTimezones } from "@altitutor/ui";
import { studentBtnOutline } from "@/shared/lib/student-visual";

type StudentSessionsCalendarViewProps = {
  interviewsOnly?: boolean;
  observeTimetable?: boolean;
  linkedSessionId?: string | null;
  onLinkedSessionHandled?: () => void;
};

export function StudentSessionsCalendarView({
  interviewsOnly = false,
  observeTimetable = false,
  linkedSessionId = null,
  onLinkedSessionHandled,
}: StudentSessionsCalendarViewProps = {}) {
  const { timezone } = useCalendarTimezones();
  const [anchor, setAnchor] = useState<Date | null>(null);
  const todayKey = schedulingDateKey(new Date(), timezone);
  const calendarAnchor = useMemo(() => anchor ?? parseISO(todayKey), [anchor, todayKey]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    null,
  );
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    if (!linkedSessionId) return;
    setSelectedSessionId(linkedSessionId);
    setIsModalOpen(true);
    onLinkedSessionHandled?.();
  }, [linkedSessionId, onLinkedSessionHandled]);
  const weekStart = useMemo(
    () => startOfWeek(calendarAnchor, { weekStartsOn: 1 }),
    [calendarAnchor],
  );
  const weekEnd = useMemo(
    () => endOfWeek(calendarAnchor, { weekStartsOn: 1 }),
    [calendarAnchor],
  );

  const { data: sessions, isError } = useStudentSessions(
    format(weekStart, "yyyy-MM-dd"),
    format(weekEnd, "yyyy-MM-dd"),
    timezone,
    observeTimetable,
  );

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  return (
    <div className="space-y-3">
      {isError && (
        <p role="status" className="text-sm text-muted-foreground">
          Your timetable could not be loaded.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => window.location.reload()}
          >
            Reload timetable
          </button>
        </p>
      )}
      <StudentInterviewCalendar
        dates={days}
        sessions={sessions ?? []}
        interviewsOnly={interviewsOnly}
        calendarControls={
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              className={studentBtnOutline}
              aria-label="Previous week"
              onClick={() => setAnchor(addDays(calendarAnchor, -7))}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              className={studentBtnOutline}
              onClick={() => setAnchor(null)}
            >
              Today
            </Button>
            <Button
              variant="outline"
              className={studentBtnOutline}
              aria-label="Next week"
              onClick={() => setAnchor(addDays(calendarAnchor, 7))}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        }
        onOpenSession={(id) => {
          setSelectedSessionId(id);
          setIsModalOpen(true);
        }}
      />
      {isModalOpen && selectedSessionId && (
        <SessionModal
          sessionId={selectedSessionId}
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedSessionId(null);
          }}
        />
      )}
    </div>
  );
}

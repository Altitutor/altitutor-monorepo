"use client";

import React, { useState, type ReactNode } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { MapPin, Video } from "lucide-react";
import {
  Badge,
  Button,
  SessionInfoGrid,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  InterviewRoundCalendarCard,
  TimedCalendar,
  CalendarEventTimes,
  type CalendarTimezones,
  useCalendarTimezones,
} from "@altitutor/ui";
import { schedulingDateKey, schedulingDayBounds, type StudentInterviewRoundSummary } from "@altitutor/shared";
import { studentModalHairline, studentModalShell } from "@/shared/lib/student-visual";
import { cn } from "@/shared/utils";
import type { StudentSessionWithStaff } from "@/shared/api/sessions";
import { StudentSessionsCard } from "@/features/sessions/components/StudentSessionsCard";
import { StudentInterviewListCard } from "./student-interview-list-card";
import { useInterviewCalendarRounds } from "../hooks/use-interviews";
import { interviewResultsHref, interviewRoomHref } from "../lib/routes";

type Entry =
  | { kind: "round"; round: StudentInterviewRoundSummary; start: string; end: string }
  | { kind: "session"; session: StudentSessionWithStaff };

function isMedicineInterviewSession(session: StudentSessionWithStaff) {
  return session.subject_name?.trim().toLowerCase() === "medicine interview";
}

function roundAction(round: StudentInterviewRoundSummary) {
  if (round.phase === "completed") return round.hasReleasedResults ? "View results" : "Awaiting results";
  if (round.delivery === "in_person") return "In person";
  return round.startedAt ? "Rejoin interview" : "Enter waiting room";
}

function interviewEnd(round: StudentInterviewRoundSummary, start: string) {
  // Older deployments may not yet include the projected end estimate.
  return round.scheduledEndAt ?? new Date(Date.parse(start) + 30 * 60_000).toISOString();
}

export function StudentInterviewCalendar({
  dates,
  sessions,
  onOpenSession,
  interviewsOnly = false,
  calendarControls,
}: {
  dates: Date[];
  sessions: StudentSessionWithStaff[];
  onOpenSession?: (id: string) => void;
  interviewsOnly?: boolean;
  calendarControls?: ReactNode;
}) {
  const timezones = useCalendarTimezones();
  const { timezone } = timezones;
  const query = useInterviewCalendarRounds();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const round = query.data?.find((r) => r.id === selectedId);
  const today = new Date();
  const todayRounds = interviewsOnly ? (query.data ?? []).filter((item) => {
    const date = item.startedAt ?? item.scheduledAt;
    return date ? schedulingDateKey(new Date(date), timezone) === schedulingDateKey(today, timezone) : item.phase !== "completed";
  }) : [];
  const calendarRounds = (query.data ?? []).filter((item) => !interviewsOnly || item.phase !== "completed");
  const calendarSessions = interviewsOnly ? sessions.filter(isMedicineInterviewSession) : sessions;
  const events = [
    ...calendarSessions.flatMap((session) =>
      session.start_at && session.end_at
        ? [
            {
              id: `session:${session.session_id}`,
              startAt: session.start_at,
              endAt: session.end_at,
              value: { kind: "session" as const, session },
            },
          ]
        : [],
    ),
    ...calendarRounds.flatMap((round) => {
      const start = round.scheduledAt ?? (interviewsOnly ? round.startedAt : null);
      if (!start) return [];
      const end = interviewEnd(round, start);
      return [
        {
          id: `round:${round.id}`,
          startAt: start,
          endAt: end,
          value: { kind: "round" as const, round, start, end },
        },
      ];
    }),
  ];
  const hasVisibleEvents = dates.some((date) => {
    const { start, end } = schedulingDayBounds(format(date, "yyyy-MM-dd"), timezone);
    return events.some(
      (event) =>
        Date.parse(event.startAt) < Date.parse(end) && Date.parse(event.endAt) > Date.parse(start),
    );
  });
  if (
    dates.length === 1 &&
    !hasVisibleEvents &&
    !query.isPending &&
    !query.isError
  )
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No sessions scheduled for today.
      </p>
    );
  return (
    <>
      {todayRounds.length > 0 && (
        <section className="space-y-3" aria-label="Today’s mock interviews">
          {todayRounds.map((item) => {
            const start = item.startedAt ?? item.scheduledAt;
            const props = {
              icon: item.delivery === "online" ? Video : MapPin,
              title: item.name,
              description: start ? <><CalendarEventTimes start={start} end={interviewEnd(item, start)} timezones={timezones} />{roundAction(item)}</> : "Start when your tutor is ready",
            };
            const href = item.phase === "completed" ? item.hasReleasedResults && interviewResultsHref(item.id) :
              item.delivery === "online" && interviewRoomHref(item.id);
            return href ? <StudentInterviewListCard key={item.id} {...props} href={href} /> :
              <StudentInterviewListCard key={item.id} {...props} onClick={() => setSelectedId(item.id)} />;
          })}
        </section>
      )}
      {calendarControls}
      {query.isError && (
        <p role="status" className="text-sm text-muted-foreground">
          Interview rounds could not be loaded.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              void query.refetch();
            }}
          >
            Retry
          </button>
        </p>
      )}
      <TimedCalendar<Entry>
        dates={dates}
        timezone={timezone}
        events={events}
        renderEvent={(entry, size) =>
          entry.kind === "round" ? (
            <InterviewRoundCalendarCard
              name={entry.round.name}
              tooltipRange={entry}
              timezones={timezones}
              onClick={() => setSelectedId(entry.round.id)}
            />
          ) : (
            <StudentSessionsCard
              session={entry.session}
              staff={entry.session.staff}
              students={entry.session.students}
              timezones={timezones}
              isCalendarView
              cardHeight={size.height}
              cardWidth={size.width}
              isExtra={entry.session.class_id === null}
              isNotAttending={entry.session.planned_absence === true}
              onClick={() => {
                if (entry.session.session_id)
                  onOpenSession?.(entry.session.session_id);
              }}
            />
          )
        }
      />
      <Sheet open={!!round} onOpenChange={(open) => { if (!open) setSelectedId(null); }}>
        <SheetContent className={cn(studentModalShell, "flex h-full max-h-[100dvh] w-full flex-col overflow-hidden rounded-none rounded-l-2xl p-0 md:w-[600px] md:max-w-none [&>button]:rounded-xl [&>button]:hover:bg-muted/80")}>
          {round && (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6">
              <SheetHeader className="mb-6">
                <SheetTitle>Interview Details</SheetTitle>
                <SheetDescription className="text-lg font-medium">{round.name}</SheetDescription>
              </SheetHeader>
              <InterviewSheetInformation round={round} timezones={timezones} />
              <div className={cn(studentModalHairline, "my-6")} />
              {round.phase === "completed" ? (
                round.hasReleasedResults ? (
                  <Button asChild><Link href={interviewResultsHref(round.id)}>View results</Link></Button>
                ) : <p className="text-sm text-muted-foreground">Awaiting results</p>
              ) : round.delivery === "online" ? (
                <Button asChild><Link href={interviewRoomHref(round.id)}>{roundAction(round)}</Link></Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Your tutor will select you when you arrive at their station.
                </p>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function InterviewSheetInformation({ round, timezones }: { round: StudentInterviewRoundSummary; timezones: CalendarTimezones }) {
  const start = round.scheduledAt ?? round.startedAt;
  const end = start ? interviewEnd(round, start) : null;
  return (
    <section className="space-y-4">
      <h3 className="text-2xl font-semibold">Interview Information</h3>
      <SessionInfoGrid
        day={start ? new Intl.DateTimeFormat("en-AU", { dateStyle: "full", timeZone: timezones.timezone }).format(new Date(start)) : "—"}
        time={start && end ? <CalendarEventTimes start={start} end={end} timezones={timezones} /> : "—"}
        timeSubline={round.scheduledAt && <span className="text-xs text-muted-foreground">Estimated duration</span>}
        subjectNode={<Badge variant="secondary">Medicine Interview</Badge>}
      />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <dt className="font-medium text-muted-foreground">Delivery:</dt>
        <dd>{round.delivery === "online" ? "Online" : "In person"}</dd>
        <dt className="font-medium text-muted-foreground">Stations:</dt>
        <dd>{round.stationCount}</dd>
      </dl>
      {round.phase !== "completed" && (
        <p className="text-sm text-muted-foreground">Your tutors control when the interview starts and finishes.</p>
      )}
    </section>
  );
}

"use client";
import { MoreVertical } from "lucide-react";
import Link from "next/link";
import { BUSINESS_TIMEZONE } from "@altitutor/shared";
import {
  Badge, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  Button,
  CalendarEventTimes,
  useCalendarTimezones,
  type CalendarTimezones,
  formatInterviewCalendarRange,
  InterviewRoundCalendarCard as RoundCard,
} from "@altitutor/ui";
import { AdminDialogShell } from "@/shared/components";
import { CalendarDetailsTooltip } from "@/shared/components/CalendarDetailsTooltip";
import {
  interviewRoundRoomUrl,
  interviewRoundStatus,
  type InterviewRoundCalendarEvent,
} from "../utils/interviewRoundEvents";

const calendarPeople = (people: { id: string; name: string }[]) =>
  people.map((person) => ({
    id: person.id,
    first_name: person.name,
    last_name: "",
  }));
export function InterviewRoundCalendarCard({
  round,
  onOpen,
  timezones,
}: {
  round: InterviewRoundCalendarEvent;
  onOpen: () => void;
  timezones?: CalendarTimezones;
}) {
  return (
    <CalendarDetailsTooltip
      enabled
      title={round.name}
      subtitle={timezones ? <CalendarEventTimes start={round.scheduledAt} end={round.endAt} timezones={timezones} showDate /> : formatInterviewCalendarRange({
        start: round.scheduledAt,
        end: round.endAt,
        timeZone: BUSINESS_TIMEZONE,
      })}
      status={interviewRoundStatus(round)}
      students={calendarPeople(round.students)}
      staff={calendarPeople(round.tutors)}
      openEntity={{
        href: interviewRoundRoomUrl(round),
        label: "Open interview",
      }}
    >
      <div data-shortcut-record className="group relative h-full [&>button]:pr-8">
        <RoundCard name={round.name} onClick={onOpen} timezones={timezones} tooltipRange={timezones ? { start: round.scheduledAt, end: round.endAt } : undefined} />
        <div className="absolute right-1 top-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-7 rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100" data-shortcut-menu aria-keyshortcuts="M" aria-label="Interview actions"><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onOpen}>Open interview</DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={interviewRoundRoomUrl(round)}>Open interview room</Link></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </CalendarDetailsTooltip>
  );
}
export function InterviewRoundInfoDialog({
  round,
  onClose,
}: {
  round: InterviewRoundCalendarEvent | null;
  onClose: () => void;
}) {
  const timezones = useCalendarTimezones(Boolean(round));
  return (
    <AdminDialogShell
      open={!!round}
      onClose={onClose}
      title={round?.name ?? "Interview"}
      subtitle="Interview session"
      contentClassName="md:max-w-3xl"
      footer={
        round ? (
          <Button asChild>
            <Link href={interviewRoundRoomUrl(round)}>Open interview</Link>
          </Button>
        ) : undefined
      }
    >
      {round && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary">{interviewRoundStatus(round)}</Badge>
            <Badge variant="outline">
              {round.delivery === "online" ? "Online" : "In person"}
            </Badge>
            <Badge variant="outline">
              {round.mode === "exam" ? "Exam mode" : "Feedback mode"}
            </Badge>
            {round.recordingEnabled && (
              <Badge variant="outline">Recording enabled</Badge>
            )}
          </div>
          <section>
            <h3 className="font-medium">Time</h3>
            <CalendarEventTimes start={round.scheduledAt} end={round.endAt} timezones={timezones} showDate />
          </section>
          <div className="grid gap-6 sm:grid-cols-2">
            {(["students", "tutors"] as const).map((kind) => (
              <section key={kind}>
                <h3 className="mb-2 font-medium capitalize">{kind}</h3>
                <ul className="space-y-2 text-sm text-muted-foreground">
                  {round[kind].map((person) => (
                    <li key={person.id} className="rounded-lg border p-3">
                      {person.name}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </AdminDialogShell>
  );
}

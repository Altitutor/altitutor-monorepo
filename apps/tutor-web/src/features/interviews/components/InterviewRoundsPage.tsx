"use client";
import { TutorEntityToolbar } from "@/features/quick-filters/components/TutorEntityToolbar";
import {
  interviewRoundDurationMinutes,
  schedulingDateKey,
  tutorDefaultDisplaySettings,
} from "@altitutor/shared";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { addDays, parseISO, startOfWeek } from "date-fns";
import {
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  TablePagination,
  CalendarEventTimes,
  TimedCalendar,
  useCalendarTimezones,
  type CalendarTimezones,
} from "@altitutor/ui";
import type {
  DataTableColumnDefinition,
  DataTableFilterDefinition,
  DataTableSortOption,
  TutorInterviewRoundSummary,
} from "@altitutor/shared";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  DoorOpen,
  Pencil,
  Plus,
  Printer,
  Trash2,
} from "lucide-react";
import { UcatRowActions } from "@/features/ucat/shared/row-actions";
import {
  tutorBtnOutline,
  tutorBtnPrimary,
  tutorDataTableProps,
  tutorToolbarProps,
} from "@/shared/lib/tutor-visual";
import {
  useInterviewCatalog,
  useInterviewListCatalog,
  useInterviewRounds,
  useInterviewPrintRound,
} from "../hooks/use-interviews";
import { choiceFilterMatches } from "@altitutor/shared";
import { InterviewError } from "./interview-ui";
import { InterviewRoundDeletion } from "./InterviewRoundDeletion";
import { InterviewRoundDialog } from "./InterviewRoundSetup";
import { InterviewBulkRoundDialog } from "./InterviewBulkRoundSetup";
import { InterviewPrintDialog } from "./InterviewPrintDialog";
import { InterviewPageHeader, interviewCrumbs } from "./interview-page";
import { roundCanEdit } from "../lib/round-calendar";
import {
  matchesMulti,
  pageRows,
  sortRows,
  useInterviewTable,
} from "./interview-table";

const columnDefinitions: DataTableColumnDefinition[] = [
  { key: "name", label: "Round", visibleByDefault: true },
  { key: "interview", label: "Interview", visibleByDefault: true },
  { key: "when", label: "When", visibleByDefault: true },
  { key: "delivery", label: "Delivery", visibleByDefault: true },
  { key: "phase", label: "Status", visibleByDefault: true },
  { key: "students", label: "Students", visibleByDefault: true },
  { key: "tutors", label: "Tutors", visibleByDefault: true },
  { key: "results", label: "Results released", visibleByDefault: false },
];

const sortOptions: DataTableSortOption[] = [
  { key: "when", label: "When" },
  { key: "name", label: "Name" },
];

function rosterFilterOptions(people: { id: string; name: string }[]) {
  return [...new Map(people.map((person) => [person.id, person])).values()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((person) => ({ label: person.name, value: person.id }));
}

function statusLabel(round: TutorInterviewRoundSummary) {
  if (round.phase === "completed") return "Completed";
  if (round.startedAt) return round.phase;
  if (round.scheduledAt) return "Scheduled";
  return "Waiting room";
}

function roundEnd(round: TutorInterviewRoundSummary, start: string) {
  const duration = interviewRoundDurationMinutes(
    round.readingTimeSeconds, round.questionTimeSeconds, round.stationCount, round.rotationAllowanceSeconds ?? 0,
  );
  return new Date(Date.parse(start) + Math.max(1, duration) * 60_000).toISOString();
}

function whenLabel(round: TutorInterviewRoundSummary, timezones: CalendarTimezones) {
  const start = round.scheduledAt ?? round.startedAt;
  return start ? <CalendarEventTimes start={start} end={roundEnd(round, start)} timezones={timezones} showDate /> : "Not scheduled";
}

function RoundActions({
  round,
  onEdit,
  onPrint,
  onDelete,
}: {
  round: TutorInterviewRoundSummary;
  onEdit: (round: TutorInterviewRoundSummary) => void;
  onPrint: (round: TutorInterviewRoundSummary) => void;
  onDelete: (round: TutorInterviewRoundSummary) => void;
}) {
  const completed = round.phase === "completed";
  const started = !!round.startedAt;
  return (
    <UcatRowActions
      actions={[
        {
          label: "Print prompts",
          icon: <Printer className="h-4 w-4" />,
          onClick: () => onPrint(round),
        },
        ...(roundCanEdit(round)
          ? [
              {
                label: "Edit round",
                icon: <Pencil className="h-4 w-4" />,
                onClick: () => onEdit(round),
              },
            ]
          : []),
        { label: started && !completed ? "Cancel round" : "Delete round", destructive: true, icon: <Trash2 className="size-4 text-destructive" />,
          onClick: () => onDelete(round) },
        ...(!completed
          ? [
              {
                label: started ? "Rejoin interview" : "Waiting room",
                icon: <DoorOpen className="h-4 w-4" />,
                href: `/interviews/rounds/${round.id}/${started ? "live" : "waiting"}`,
              },
            ]
          : [
              {
                label: "Review results",
                icon: <ClipboardList className="h-4 w-4" />,
                href: `/interviews/rounds/${round.id}/results`,
              },
            ]),
      ]}
    />
  );
}

function RoundDetailsTooltip({
  round,
  interviewName,
  className,
  timezones,
  children,
  compact = false,
  onEdit,
  onPrint,
}: {
  round: TutorInterviewRoundSummary;
  interviewName: string;
  compact?: boolean;
  onEdit: (round: TutorInterviewRoundSummary) => void;
  onPrint: (round: TutorInterviewRoundSummary) => void;
  className?: string;
  timezones: CalendarTimezones;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerHovered = useRef(false);
  const contentHovered = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = () => {
    cancel();
    timer.current = setTimeout(() => setOpen(true), 250);
  };
  const hide = () => {
    cancel();
    timer.current = setTimeout(() => {
      if (triggerHovered.current || contentHovered.current) return;
      setOpen(false);
    }, 200);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div
          className={className}
          onMouseEnter={() => {
            if (compact) return;
            triggerHovered.current = true;
            show();
          }}
          onMouseLeave={() => {
            if (compact) return;
            triggerHovered.current = false;
            hide();
          }}
        >
          {compact ? (
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex h-full w-full items-center overflow-hidden px-1 text-left text-xs font-medium"
                aria-label={`View ${round.name}`}
              >
                <span className="truncate">{round.name}</span>
              </button>
            </PopoverTrigger>
          ) : (
            children
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="right"
        className="z-[100] w-80 max-w-[calc(100vw-24px)] border bg-popover p-4 text-popover-foreground shadow-lg"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onMouseEnter={() => {
          if (compact) return;
          contentHovered.current = true;
          cancel();
        }}
        onMouseLeave={() => {
          if (compact) return;
          contentHovered.current = false;
          hide();
        }}
      >
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold">{round.name}</h3>
            </div>
            <p className="text-xs text-muted-foreground">{interviewName}</p>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="secondary">{statusLabel(round)}</Badge>
              <Badge variant="outline">
                {round.delivery === "online" ? "Online" : "In person"}
              </Badge>
              <Badge variant="outline">
                {round.mode === "exam" ? "Exam" : "Feedback"}
              </Badge>
            </div>
            {whenLabel(round, timezones)}
            {round.recordingEnabled ? <p className="text-xs text-muted-foreground">Recording on</p> : null}
          </div>
          <section className="space-y-1">
            <h4 className="text-xs font-medium">Students</h4>
            {round.students.length ? (
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {round.students.map((student) => (
                  <li key={student.id}>{student.name}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">None</p>
            )}
          </section>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => {
              setOpen(false);
              onPrint(round);
            }}>
              <Printer className="mr-2 size-4" />Print prompts
            </Button>
            {roundCanEdit(round) && (
              <Button variant="outline" size="sm" onClick={() => {
                setOpen(false);
                onEdit(round);
              }}>Edit round</Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link href={`/interviews/rounds/${round.id}/${round.phase === "completed" ? "results" : round.startedAt ? "live" : "waiting"}`}>
                {round.phase === "completed" ? "Review results" : round.startedAt ? "Rejoin interview" : "Waiting room"}
              </Link>
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function RoundsCalendar({
  rounds,
  interviewName,
  onEdit,
  onPrint,
  onDelete,
  dayCount,
}: {
  dayCount: 1 | 3 | 7;
  rounds: TutorInterviewRoundSummary[];
  interviewName: (id: string) => string;
  onEdit: (round: TutorInterviewRoundSummary) => void;
  onPrint: (round: TutorInterviewRoundSummary) => void;
  onDelete: (round: TutorInterviewRoundSummary) => void;
}) {
  const timezones = useCalendarTimezones();
  const [selection, setAnchor] = useState<Date | null>(null);
  const anchor = selection ?? parseISO(schedulingDateKey(new Date(), timezones.timezone));
  const weekStart = dayCount === 7 ? startOfWeek(anchor, { weekStartsOn: 1 }) : anchor;
  const days = Array.from({ length: dayCount }, (_, index) => addDays(weekStart, index));
  const events = rounds.flatMap((round) => round.scheduledAt ? [{
    id: round.id, startAt: round.scheduledAt, endAt: roundEnd(round, round.scheduledAt), value: round,
  }] : []);
  const unscheduled = rounds.filter((round) => !round.scheduledAt);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="outline"
          className={tutorBtnOutline}
          onClick={() => setAnchor(addDays(anchor, -dayCount))}
          aria-label="Previous period"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          className={tutorBtnOutline}
          onClick={() => setAnchor(null)}
        >
          Today
        </Button>
        <Button
          variant="outline"
          className={tutorBtnOutline}
          onClick={() => setAnchor(addDays(anchor, dayCount))}
          aria-label="Next period"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="overflow-hidden rounded-xl border">
        <TimedCalendar
          dates={days}
          timezone={timezones.timezone}
          events={events}
          renderEvent={(round, size) => (
            <RoundDetailsTooltip
              round={round}
              interviewName={interviewName(round.interviewId)}
              timezones={timezones}
              compact={size.height < 49}
              onEdit={onEdit}
              onPrint={onPrint}
              className="h-full overflow-hidden rounded-lg border bg-card px-1.5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-1">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium">{round.name}</p>
                  {round.scheduledAt && <CalendarEventTimes start={round.scheduledAt} end={roundEnd(round, round.scheduledAt)} timezones={timezones} />}
                </div>
                <RoundActions round={round} onEdit={onEdit} onPrint={onPrint} onDelete={onDelete} />
              </div>
            </RoundDetailsTooltip>
          )}
        />
      </div>
      {unscheduled.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Not on the calendar</h2>
          <div className="divide-y rounded-xl border">
            {unscheduled.map((round) => (
              <div
                key={round.id}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div>
                  <p className="font-medium">{round.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {interviewName(round.interviewId)} · {statusLabel(round)} ·{" "}
                    {round.students.length} students
                  </p>
                </div>
                <RoundActions round={round} onEdit={onEdit} onPrint={onPrint} onDelete={onDelete} />
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function InterviewRoundsPage() {
  const timezones = useCalendarTimezones();
  const { timezone } = timezones;
  const router = useRouter();
  const searchParams = useSearchParams();
  const listCatalogQuery = useInterviewListCatalog();
  const roundsQuery = useInterviewRounds();
  const table = useInterviewTable(
    columnDefinitions
      .filter((column) => column.visibleByDefault)
      .map((column) => column.key),
    undefined,
    { sortBy: "when", sortDirection: "desc" },
  );
  const [view, setView] = useState<"calendar" | "table">("table");
  const [dayCount, setDayCount] = useState<1 | 3 | 7>(7);
  const [creating, setCreating] = useState(false);
  const [bulkCreating, setBulkCreating] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<TutorInterviewRoundSummary | null>(null);
  const printingQuery = useInterviewPrintRound(printingId ?? "");
  const printing = printingId && printingQuery.isFetchedAfterMount && !printingQuery.isFetching && !printingQuery.isError
    ? printingQuery.data : null;
  const setPrinting = (round: TutorInterviewRoundSummary | null) => setPrintingId(round?.id ?? null);
  const [editing, setEditing] = useState<TutorInterviewRoundSummary | null>(null);
  const [dismissedEditId, setDismissedEditId] = useState<string | null>(null);
  const catalog = listCatalogQuery.data;
  const editRoundId = searchParams.get("edit");
  const linkedRound =
    editRoundId && dismissedEditId !== editRoundId
      ? ((roundsQuery.data ?? []).find(
          (round) =>
            round.id === editRoundId &&
            !round.startedAt &&
            round.phase !== "completed",
        ) ?? null)
      : null;
  const activeRound = editing ?? linkedRound;
  const catalogueNeeded = creating || bulkCreating || !!activeRound;
  const catalogQuery = useInterviewCatalog({ enabled: catalogueNeeded });
  const editingCatalog = catalogQuery.data;
  const closeRoundDialog = () => {
    setCreating(false);
    setEditing(null);
    if (editRoundId) {
      setDismissedEditId(editRoundId);
      router.replace("/interviews/rounds");
    }
  };
  const interviewName = (id: string) =>
    catalog?.interviews.find((interview) => interview.id === id)?.name ??
    "Interview";

  const filterDefinitions: DataTableFilterDefinition[] = [
    { key: "students", label: "Students", choiceOperators: true, searchable: true,
      options: rosterFilterOptions([...(catalog?.students ?? []), ...(roundsQuery.data ?? []).flatMap((round) => round.students)]) },
    { key: "tutors", label: "Tutors", choiceOperators: true, searchable: true,
      options: rosterFilterOptions([...(catalog?.tutors ?? []), ...(roundsQuery.data ?? []).flatMap((round) => round.tutors)]) },
    { key: "mine", label: "My rounds", options: [{ label: "Assigned to me", value: "yes" }] },
    {
      key: "date",
      label: "Date",
      type: "date-range",
      fromKey: "from",
      toKey: "to",
    },
    {
      key: "delivery",
      label: "Delivery",
      options: [
        { label: "Online", value: "online" },
        { label: "In person", value: "in_person" },
      ],
    },
    {
      key: "phase",
      label: "Status",
      options: [
        { label: "Waiting", value: "waiting" },
        { label: "Reading", value: "reading" },
        { label: "Questions", value: "questions" },
        { label: "Feedback", value: "feedback" },
        { label: "Completed", value: "completed" },
      ],
    },
  ];

  const rounds = useMemo(() => {
    const names = new Map(
      (catalog?.interviews ?? []).map((interview) => [
        interview.id,
        interview.name,
      ]),
    );
    const query = table.state.search.trim().toLowerCase();
    const rows = (roundsQuery.data ?? []).filter((round) => {
      const name =
        `${round.name} ${names.get(round.interviewId) ?? ""}`.toLowerCase();
      const when = new Date(
        round.scheduledAt ?? round.startedAt ?? round.createdAt,
      );
      const date = Number.isFinite(when.getTime())
        ? schedulingDateKey(when, timezone)
        : "";
      const from = table.state.filters.from?.[0];
      const to = table.state.filters.to?.[0];
      return (
        (typeof from !== "string" || !from || (!!date && date >= from)) &&
        (typeof to !== "string" || !to || (!!date && date <= to)) &&
        (!query || name.includes(query)) &&
        matchesMulti(table.state.filters, "delivery", round.delivery) &&
        matchesMulti(table.state.filters, "phase", round.phase) &&
        choiceFilterMatches(table.state.filters.students ?? [], round.studentIds, table.state.filters.students__operator?.[0]) &&
        choiceFilterMatches(table.state.filters.tutors ?? [], round.tutors.map((tutor) => tutor.id), table.state.filters.tutors__operator?.[0]) &&
        (!(table.state.filters.mine ?? []).includes("yes") || round.assignments.some((assignment) => assignment.tutorId === catalog?.actorId))
      );
    });
    return sortRows(rows, table.state, "when", {
      when: (round) => round.scheduledAt ?? round.startedAt ?? round.createdAt,
      name: (round) => round.name,
    });
  }, [catalog?.interviews, catalog?.actorId, roundsQuery.data, table.state, timezone]);

  const paged = pageRows(rounds, table.state.page, table.state.pageSize);
  const visible = new Set(table.state.visibleColumns);

  return (
    <div className="space-y-6 py-8 md:py-10">
      <InterviewPageHeader
        title="Interview rounds"
        backHref="/interviews"
        backLabel="Back to interviews"
        breadcrumbs={interviewCrumbs("Interview rounds")}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className={tutorBtnPrimary}>
                <Plus className="mr-2 h-4 w-4" />
                New round
                <ChevronDown className="ml-2 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setCreating(true)}>
                Single round
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setBulkCreating(true)}>
                Multiple rounds
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <InterviewError
        error={listCatalogQuery.error ?? roundsQuery.error}
        retry={() => {
          void listCatalogQuery.refetch();
          void roundsQuery.refetch();
        }}
      />
      <TutorEntityToolbar
        pageKey={"interview_rounds"}
        defaultSettings={tutorDefaultDisplaySettings(
          table.state.defaultVisibleColumns ?? [],
          { layout: "table" },
        )}
        state={table.state}
        onSearchChange={table.actions.onSearchChange}
        onFiltersChange={table.actions.onFiltersChange}
        onSortChange={table.actions.onSortChange}
        onGroupByChange={table.actions.onGroupByChange}
        onVisibleColumnsChange={table.actions.onVisibleColumnsChange}
        onQuickFilterApply={table.actions.onQuickFilterApply}
        onReset={table.actions.onReset}
        filterDefinitions={filterDefinitions}
        columnDefinitions={columnDefinitions}
        sortOptions={sortOptions}
        searchPlaceholder="Search rounds"
        viewContent={view === "calendar" ? <label className="flex items-center justify-between gap-3 p-3 text-sm">Calendar range
          <select aria-label="Calendar range" className="rounded-md border bg-background px-2 py-1" value={dayCount}
            onChange={(event) => setDayCount(Number(event.target.value) as 1 | 3 | 7)}>
            <option value={1}>One day</option><option value={3}>Three days</option><option value={7}>One week</option>
          </select>
        </label> : undefined}
        view={{
          value: view,
          options: [
            { value: "table", label: "Table" },
            { value: "calendar", label: "Calendar" },
          ],
          onChange: (next) => {
            if (next === "table" || next === "calendar") setView(next);
          },
          onPresetApply: (settings) => {
            if (settings.layout === "table" || settings.layout === "calendar")
              setView(settings.layout);
          },
        }}
        {...tutorToolbarProps}
      />
      {roundsQuery.isPending && !roundsQuery.data ? (
        <p className="text-sm text-muted-foreground">Loading rounds…</p>
      ) : view === "calendar" ? (
        <RoundsCalendar
          rounds={rounds}
          dayCount={dayCount}
          interviewName={interviewName}
          onEdit={setEditing}
          onPrint={setPrinting}
          onDelete={setDeleting}
        />
      ) : paged.total === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No rounds match these filters.
        </p>
      ) : (
        <>
          <DataTable
            {...tutorDataTableProps}
            pagination="external"
            columns={[
              ...(visible.has("name")
                ? [
                    {
                      id: "name",
                      header: "Round",
                      cell: ({
                        row,
                      }: {
                        row: { original: TutorInterviewRoundSummary };
                      }) => (
                        <span className="font-medium">{row.original.name}</span>
                      ),
                    },
                  ]
                : []),
              ...(visible.has("interview")
                ? [
                    {
                      id: "interview",
                      header: "Interview",
                      cell: ({ row }: { row: { original: TutorInterviewRoundSummary } }) =>
                        interviewName(row.original.interviewId),
                    },
                  ]
                : []),
              ...(visible.has("when")
                ? [
                    {
                      id: "when",
                      header: "When",
                      cell: ({ row }: { row: { original: TutorInterviewRoundSummary } }) =>
                        whenLabel(row.original, timezones),
                    },
                  ]
                : []),
              ...(visible.has("delivery")
                ? [
                    {
                      id: "delivery",
                      header: "Delivery",
                      cell: ({ row }: { row: { original: TutorInterviewRoundSummary } }) =>
                        row.original.delivery === "online"
                          ? "Online"
                          : "In person",
                    },
                  ]
                : []),
              ...(visible.has("phase")
                ? [
                    {
                      id: "phase",
                      header: "Status",
                      cell: ({
                        row,
                      }: {
                        row: { original: TutorInterviewRoundSummary };
                      }) => (
                        <Badge variant="secondary">
                          {statusLabel(row.original)}
                        </Badge>
                      ),
                    },
                  ]
                : []),
              ...(visible.has("students")
                ? [
                    {
                      id: "students",
                      header: "Students",
                      cell: ({ row }: { row: { original: TutorInterviewRoundSummary } }) =>
                        <ul>{row.original.students.map((student) => <li key={student.id}>{student.name}</li>)}</ul>,
                    },
                  ]
                : []),
              ...(visible.has("tutors") ? [{
                id: "tutors", header: "Tutors",
                cell: ({ row }: { row: { original: TutorInterviewRoundSummary } }) => <ul>{row.original.tutors.map((tutor) => <li key={tutor.id}>{tutor.name}</li>)}</ul>,
              }] : []),
              ...(visible.has("results")
                ? [
                    {
                      id: "results",
                      header: "Results released",
                      cell: ({
                        row,
                      }: {
                        row: { original: TutorInterviewRoundSummary };
                      }) => (
                        <Badge
                          variant={
                            row.original.releasedResultCount
                              ? "default"
                              : "secondary"
                          }
                        >
                          {row.original.releasedResultCount
                            ? "Released"
                            : "Not released"}
                        </Badge>
                      ),
                    },
                  ]
                : []),
              {
                id: "actions",
                header: "Actions",
                cell: ({ row }: { row: { original: TutorInterviewRoundSummary } }) => (
                  <div className="flex justify-end">
                    <RoundActions
                      round={row.original}
                      onEdit={setEditing}
                      onPrint={setPrinting}
                      onDelete={setDeleting}
                    />
                  </div>
                ),
              },
            ]}
            data={paged.rows}
          />
          <TablePagination
            page={paged.page}
            pageSize={table.state.pageSize}
            total={paged.total}
            onPageChange={table.actions.onPageChange}
            onPageSizeChange={table.actions.onPageSizeChange}
            pageSizeOptions={[10, 20, 50]}
            className="pt-3"
          />
        </>
      )}
      {deleting && <InterviewRoundDeletion key={deleting.id} round={deleting} open
        onOpenChange={(open) => { if (!open) setDeleting(null); }} />}
      {catalogueNeeded && !editingCatalog ? (
        <div className="space-y-2">
          {catalogQuery.isError ? <InterviewError error={catalogQuery.error} retry={() => { void catalogQuery.refetch(); }} />
            : <p role="status">Loading round setup…</p>}
          <Button variant="outline" onClick={() => { closeRoundDialog(); setBulkCreating(false); }}>Cancel setup</Button>
        </div>
      ) : null}
      {editingCatalog && bulkCreating ? (
        <InterviewBulkRoundDialog
          open
          onClose={() => setBulkCreating(false)}
          catalog={editingCatalog}
        />
      ) : null}
      {printingId && !printing ? (
        <div className="space-y-2">
          {printingQuery.isError && !printingQuery.isFetching ? (
            <InterviewError error={printingQuery.error} retry={() => { void printingQuery.refetch(); }} />
          ) : <p role="status">Loading print prompts…</p>}
          <Button variant="outline" onClick={() => setPrinting(null)}>Cancel printing</Button>
        </div>
      ) : null}
      {printing ? (
        <InterviewPrintDialog
          round={printing}
          onClose={() => setPrinting(null)}
        />
      ) : null}
      {editingCatalog && (creating || activeRound) ? (
        <InterviewRoundDialog
          key={activeRound?.id ?? "new"}
          open
          onClose={closeRoundDialog}
          catalog={editingCatalog}
          existingRound={activeRound ?? undefined}
        />
      ) : null}
    </div>
  );
}

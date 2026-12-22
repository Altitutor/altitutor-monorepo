"use client";

import { useCalendarTimezones } from "@altitutor/ui";

import { useSessionTopics } from '../hooks/useSessionTopics';
import { sessionQueueOptions } from '@/features/reconciliation/api/sessionQueues';

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
  type ToolbarView,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Input,
  SkeletonTable,
  DataTableToolbar,
  TablePagination,
} from "@altitutor/ui";
import { ArrowUpDown, Search } from "lucide-react";
import {
  encodeViewConfig,
  getViewSettings,
  resolveQuickFilterPlaceholders,
  Supabase,
  type QuickFilter,
  type DisplaySettings,
  type DataTableFilterDefinition,
  DataTableSortOption,
  DataTableColumnDefinition,
} from "@altitutor/shared";
import { cn, formatSessionType } from "@/shared/utils/index";
import { ViewClassModal } from "@/features/classes";
import { useCurrentStaff } from "@/shared/hooks";
import { LogSessionModal, EditTutorLogDialog } from "@/features/tutor-logs";
import { useAdminUrlSync } from "@/shared/hooks/useAdminUrlSync";
import { useInterviewRoundEvents } from "../hooks/useInterviewRoundEvents";
import {
  filterInterviewRoundEvents,
  type InterviewRoundCalendarEvent,
} from "../utils/interviewRoundEvents";
import { InterviewRoundInfoDialog } from "./InterviewRoundCalendarCard";
import { SessionsCalendarView } from "./SessionsCalendarView";
import { format, startOfWeek, endOfWeek } from "date-fns";
import { useSessionsTable } from "../hooks/useSessionsTable";
import { useSessionsTableModals } from "../hooks/useSessionsTableModals";
import { useDataTable } from "@/shared/hooks/useDataTable";
import { useQuickFilters } from "@/features/quick-filters/hooks/useQuickFilters";
import { LogAbsenceDialog, LogStaffAbsenceDialog } from "./absences";
import { SessionsTableRow, SessionsTableRowStudentActions } from "./SessionsTableRow";
import { getShortSessionName } from "../utils/session-helpers";
import { resolveSessionRelativeDates, sessionViewTimezone } from "../utils/sessionViewTimezone";
import { useUninvoicedSessions } from "@/features/reconciliation/api/queries";
import { useStudentSessionBillingDetails } from "../hooks/useStudentSessionBillingDetails";

const SESSION_TYPES = ["INTERVIEW", ...Supabase.Constants.public.Enums.session_type] as const;

type SessionsTableProps = {
  renderMode?: "table" | "calendar";
  toolbarView?: ToolbarView;
  applySavedViewLayout?: boolean;
  urlBackedLayout?: boolean;
  initialCalendarDate?: string;
  initialCalendarMode?: "day" | "week";
  studentId?: string;
  staffId?: string;
  parentId?: string;
  classId?: string;
  adminShiftId?: string;
  limit?: number;
  rangeStart?: string; // YYYY-MM-DD
  rangeEnd?: string; // YYYY-MM-DD
  onOpenSession?: (id: string) => void;
  onOpenStudent?: (id: string) => void;
  onOpenStaff?: (id: string) => void;
  hideBilling?: boolean; // Hide invoice status badges
  hideStudentFilter?: boolean; // Hide student filter UI
  hideTypeFilter?: boolean; // Hide type filter UI
  hideTutorLogFilter?: boolean; // Hide tutor log filter UI
  hideSearch?: boolean; // Hide search input
  hideTypeColumn?: boolean; // Hide Type column
  hideClassColumn?: boolean; // Hide Class column
  hideStudentsColumn?: boolean; // Hide Students column
  initialStudentFilters?: string[]; // Initial student filters (for external filter control)
  skipUrlSync?: boolean; // Keep table state local when embedded in modals
  hideToolbar?: boolean;
  hidePagination?: boolean;
  fillHeight?: boolean;
  attendanceView?: "student" | "staff"; // Specialized attendance table mode for student/staff tabs
  onUndoLogAbsenceStudent?: (payload: {
    studentId: string;
    studentName: string;
    sessionsStudentsId: string;
    action: "credit" | "reschedule";
    rescheduledSessionTitle?: string;
    sessionShortName: string;
  }) => void;
  onUndoLogAbsenceStaff?: (payload: {
    staffId: string;
    staffName: string;
    sessionsStaffId: string;
    action: "log" | "swap";
    swappedStaffName?: string;
    sessionShortName: string;
  }) => void;
  onRemoveStudentFromSession?: (
    sessionId: string,
    studentId: string,
    studentName: string,
    sessionShortName?: string,
  ) => void;
  onRemoveStaffFromSession?: (
    sessionId: string,
    staffId: string,
    staffName: string,
    sessionShortName?: string,
  ) => void;
  onRemoveParentFromSession?: (
    sessionId: string,
    sessionShortName?: string,
  ) => void;
};

export function SessionsTable({
  renderMode = "table",
  toolbarView,
  applySavedViewLayout = Boolean(toolbarView?.onPresetApply),
  urlBackedLayout = false,
  initialCalendarDate,
  initialCalendarMode,
  studentId,
  staffId,
  parentId,
  classId,
  adminShiftId,
  limit,
  rangeStart,
  rangeEnd,
  onOpenSession,
  onOpenStudent,
  onOpenStaff,
  hideBilling = false,
  hideStudentFilter = false,
  hideTypeFilter = false,
  hideTutorLogFilter = false,
  hideSearch: _hideSearch = false,
  hideTypeColumn = false,
  hideClassColumn = false,
  hideStudentsColumn = false,
  initialStudentFilters = [],
  skipUrlSync = false,
  hideToolbar = false,
  hidePagination = false,
  fillHeight = false,
  attendanceView,
  onUndoLogAbsenceStudent,
  onUndoLogAbsenceStaff,
  onRemoveStudentFromSession,
  onRemoveStaffFromSession,
  onRemoveParentFromSession,
}: SessionsTableProps) {
  const [calendarRange, setCalendarRange] = useState(() => {
    const anchor =
      initialCalendarDate && /^\d{4}-\d{2}-\d{2}$/.test(initialCalendarDate)
        ? new Date(initialCalendarDate + "T12:00:00")
        : new Date();
    return {
      from: format(
        initialCalendarMode === "day"
          ? anchor
          : startOfWeek(anchor, { weekStartsOn: 1 }),
        "yyyy-MM-dd",
      ),
      to: format(
        initialCalendarMode === "day"
          ? anchor
          : endOfWeek(anchor, { weekStartsOn: 1 }),
        "yyyy-MM-dd",
      ),
    };
  });
  const changeCalendarRange = useCallback(
    (from: string, to: string) =>
      setCalendarRange((previous) =>
        previous.from === from && previous.to === to ? previous : { from, to },
      ),
    [],
  );
  const isStudentAttendanceView = attendanceView === "student";
  const isStaffAttendanceView = attendanceView === "staff";
  useAdminUrlSync();
  const { data: currentStaff } = useCurrentStaff();
  const { data: savedViews = [] } = useQuickFilters("sessions", undefined, !!toolbarView);
  const [selectedRound, setSelectedRound] =
    useState<InterviewRoundCalendarEvent | null>(null);
  const [studentFilterSearch, setStudentFilterSearch] = useState("");
  const [staffFilterSearch, setStaffFilterSearch] = useState("");
  const [subjectFilterSearch, setSubjectFilterSearch] = useState("");

  const defaultFilters = useMemo(() => ({}), []);
  const defaultSort = useMemo(
    () => ({ field: "start_at", direction: "asc" as const }),
    [],
  );
  const defaultVisibleColumns = useMemo(() => {
    if (isStudentAttendanceView) {
      return [
        "date",
        "time",
        "class",
        "planned_attendance",
        "actual_attendance",
        "absence_treatment",
        "invoice",
      ];
    }
    if (isStaffAttendanceView) {
      return [
        "date",
        "time",
        "class",
        "planned_attendance",
        "actual_attendance",
        "tutor_log",
      ];
    }
    return ["date", "time", "class", "staff", "students", "tutor_log"];
  }, [isStaffAttendanceView, isStudentAttendanceView]);

  const quickFilters = useMemo(() => {
    if (!toolbarView) return savedViews;
    const settings: DisplaySettings = {
      layout: "calendar",
      filters: {},
      sortBy: defaultSort.field,
      sortDirection: defaultSort.direction,
      groupBy: null,
      visibleColumns: defaultVisibleColumns,
    };
    const builtIn = (
      id: string,
      name: string,
      config: DisplaySettings,
    ): QuickFilter => ({
      id: `builtin:sessions:${id}`,
      name,
      target_entity: "sessions",
      user_id: null,
      created_at: "",
      updated_at: "",
      config: encodeViewConfig(config),
    });
    if (studentId || staffId || parentId) {
      const contextualSettings = { ...settings, layout: 'table' as const };
      return [
        builtIn('context-all', 'All sessions', contextualSettings),
        builtIn('context-upcoming', 'Upcoming', { ...contextualSettings, filters: { from: ['$TODAY$'], date__relative: [{ token: '$TODAY$', fromKey: 'from', toKey: 'to', operator: 'on_or_after' }] } }),
        builtIn('context-past', 'Past', { ...contextualSettings, sortDirection: 'desc', filters: { to: ['$YESTERDAY$'], date__relative: [{ token: '$YESTERDAY$', fromKey: 'from', toKey: 'to', operator: 'on_or_before' }] } }),
        ...savedViews.filter(view => !view.id.startsWith('builtin:sessions:')),
      ];
    }
    return [builtIn("calendar", "Calendar", settings), ...savedViews];
  }, [savedViews, toolbarView, defaultSort, defaultVisibleColumns, studentId, staffId, parentId]);

  const { timezone } = useCalendarTimezones();
  const tableTimezone = sessionViewTimezone("table", timezone);
  const dateFilterTimezone = sessionViewTimezone(renderMode, timezone);
  const {
    state,
    setSearch,
    setSort,
    setFilters,
    setViewLayout,
    setPage,
    setPageSize,
    setVisibleColumns,
    applyQuickFilter,
    resetFilters,
  } = useDataTable({
    dateFilterTimezone,
    defaultFilters,
    defaultSort,
    defaultVisibleColumns,
    filterKeys: [
      "type",
      "subject",
      "student",
      "staff",
      "tutor_log",
      "reconciliation",
      "calendar_days",
      "from",
      "to",
    ],
    skipUrlSync,
    urlAuthoritative: urlBackedLayout,
  });

  const previousTimezone = useRef(dateFilterTimezone);
  const relativeBounds = useRef<Record<string, { raw: unknown[]; resolved: unknown[] }>>({});
  const filtersForTimezone = useCallback((current: Record<string, unknown[]>, timezone: string) => {
    let filters = resolveSessionRelativeDates(current, timezone);
    for (const [key, bound] of Object.entries(relativeBounds.current)) {
      if (JSON.stringify(current[key]) !== JSON.stringify(bound.resolved)) {
        delete relativeBounds.current[key];
        continue;
      }
      const resolved = resolveQuickFilterPlaceholders({ [key]: bound.raw }, undefined, timezone)[key];
      bound.resolved = resolved;
      if (JSON.stringify(filters[key]) !== JSON.stringify(resolved)) filters = { ...filters, [key]: resolved };
    }
    return filters;
  }, []);
  useEffect(() => {
    if (urlBackedLayout) return;
    if (previousTimezone.current === dateFilterTimezone) return;
    previousTimezone.current = dateFilterTimezone;
    const filters = filtersForTimezone(state.filters, dateFilterTimezone);
    if (filters !== state.filters) setFilters(filters);
  }, [dateFilterTimezone, filtersForTimezone, state.filters, setFilters, urlBackedLayout]);

  const calendarDays = (filters: Record<string, unknown[]>) => {
    const days = Number(filters.calendar_days?.[0]);
    return days === 1 || days === 3 || days === 7 ? days : initialCalendarMode === "day" ? 1 : 7;
  };
  const calendarFrom = String(state.filters.from?.[0] ?? "");
  const calendarTo = String(state.filters.to?.[0] ?? "");
  const calendarTimezone = renderMode === "calendar" ? timezone : undefined;
  const queryRangeStart =
    renderMode === "calendar"
      ? [calendarRange.from, calendarFrom].filter(Boolean).sort().at(-1)
      : rangeStart;
  const queryRangeEnd =
    renderMode === "calendar"
      ? [calendarRange.to, calendarTo].filter(Boolean).sort()[0]
      : rangeEnd;
  // Use the main hook for all business logic
  const {
    // Data
    allSessions,
    filteredSessions,
    classesById,
    sessionStudents,
    sessionStaff,
    tutorLogs,
    isLoading,
    error,
    isFetching,
    refetch,
    filteredStudents,
    filteredStaff,

    // Formatting helpers
    formatDate,
    getTimeRange,
    getClassDisplayName,
    getClassShortDisplayName,
    subjectsById,
  } = useSessionsTable({
    studentId,
    staffId,
    parentId,
    classId,
    adminShiftId,
    limit,
    rangeStart: queryRangeStart,
    rangeEnd: queryRangeEnd,
    timezone: calendarTimezone,
    hideStudentFilter,
    initialStudentFilters,
    studentSearchQuery: studentFilterSearch,
    staffSearchQuery: staffFilterSearch,
    state, // Pass the data table state
  });

  const modals = useSessionsTableModals(refetch);

  const { invoiceDetailsById, previewsBySessionId } =
    useStudentSessionBillingDetails({
      enabled: isStudentAttendanceView,
      studentId,
      sessions: allSessions,
      classesById,
      sessionStudents,
    });

  const { data: uninvoicedSessions = [] } = useUninvoicedSessions(isStudentAttendanceView);
  const billingQueues = state.filters.reconciliation;
  const uninvoicedSessionsStudentsIds = useMemo(() => {
    return new Set(
      uninvoicedSessions
        .filter((s) => !studentId || s.student_id === studentId)
        .map((s) => s.sessions_students_id),
    );
  }, [uninvoicedSessions, studentId]);

  const subjectFilterOptions = useMemo(() => {
    const list = Object.values(subjectsById);
    const q = subjectFilterSearch.trim().toLowerCase();
    const filtered = q
      ? list.filter((s) => {
          const longName = (s.long_name ?? "").toLowerCase();
          const shortName = (s.short_name ?? "").toLowerCase();
          const name = (s.name ?? "").toLowerCase();
          return (
            longName.includes(q) || shortName.includes(q) || name.includes(q)
          );
        })
      : list;
    return filtered
      .sort((a, b) => (a.long_name ?? "").localeCompare(b.long_name ?? ""))
      .map((s) => ({ label: s.long_name ?? "", value: s.id }));
  }, [subjectsById, subjectFilterSearch]);

  const filterDefinitions: DataTableFilterDefinition[] = useMemo(
    () => [
      ...(hideTypeFilter
        ? []
        : [
            {
              key: "type",
              choiceOperators: true,
              label: "Session Type",
              options: SESSION_TYPES.map((t) => ({
                label: t === "INTERVIEW" ? "Interview round" : formatSessionType(t),
                value: t,
              })),
            },
          ]),
      {
        key: "subject",
        choiceOperators: true,
        label: "Subject",
        options: subjectFilterOptions,
        searchable: true,
        searchPlaceholder: "Search subjects...",
      },
      ...(hideStudentFilter
        ? []
        : [
            {
              key: "student",
              choiceOperators: true,
              label: "Student",
              options: filteredStudents.map((s) => ({
                label: `${s.first_name} ${s.last_name}`,
                value: s.id,
              })),
              searchable: true,
              searchPlaceholder: "Search students...",
            },
          ]),
      ...[
        {
          key: "staff",
          choiceOperators: true,
          label: "Staff",
          options: filteredStaff.map((s) => ({
            label: `${s.first_name} ${s.last_name}`,
            value: s.id,
          })),
          searchable: true,
          searchPlaceholder: "Search staff...",
        },
      ],
      ...(hideTutorLogFilter
        ? []
        : [
            {
              key: "tutor_log",
              choiceOperators: true,
              label: "Tutor Log",
              options: [
                { label: "Logged", value: "logged" },
                { label: "Unlogged", value: "unlogged" },
              ],
            },
          ]),
      {
        key: "date",
        label: "Date",
        type: "date-range",
        fromKey: "from",
        toKey: "to",
      },
    ],
    [
      filteredStaff,
      filteredStudents,
      hideStudentFilter,
      hideTutorLogFilter,
      hideTypeFilter,
      subjectFilterOptions,
    ],
  );

  const availableFilters = toolbarView
    ? [...filterDefinitions, { key: 'reconciliation', label: 'Reconciliation', options: sessionQueueOptions }]
    : filterDefinitions;

  const sortOptions: DataTableSortOption[] = [
    { key: "start_at", label: "Date" },
  ];

  const columnDefinitions: DataTableColumnDefinition[] = useMemo(() => {
    if (isStudentAttendanceView) {
      return [
        { key: "date", label: "Date" },
        { key: "time", label: "Time" },
        { key: "class", label: "Subject" },
        { key: "planned_attendance", label: "Planned Attendance" },
        { key: "actual_attendance", label: "Actual Attendance" },
        { key: "absence_treatment", label: "Absence Treatment" },
        { key: "invoice", label: "Invoice" },
      ];
    }
    if (isStaffAttendanceView) {
      return [
        { key: "date", label: "Date" },
        { key: "time", label: "Time" },
        { key: "class", label: "Subject" },
        { key: "planned_attendance", label: "Planned Attendance" },
        { key: "actual_attendance", label: "Actual Attendance" },
        { key: "tutor_log", label: "Tutor Log" },
      ];
    }
    return [
      { key: "date", label: "Date" },
      { key: "time", label: "Time" },
      { key: "class", label: "Subject" },
      { key: "staff", label: "Staff" },
      { key: "students", label: "Students" },
      { key: "topics", label: "Topics" },
      { key: "tutor_log", label: "Tutor Log" },
    ];
  }, [isStaffAttendanceView, isStudentAttendanceView]);

  const handleSessionClick = useCallback(
    (id: string) => {
      onOpenSession?.(id);
    },
    [onOpenSession],
  );

  const handleClassClick = useCallback(
    (classId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      modals.openClassModal(classId);
    },
    [modals],
  );

  const { data: allRoundEvents = [], error: roundError } =
    useInterviewRoundEvents(queryRangeStart, queryRangeEnd, true, calendarTimezone);
  const roundEvents = billingQueues?.length ? [] : filterInterviewRoundEvents(
    allRoundEvents,
    {
      ...state.filters,
      ...(hideStudentFilter && initialStudentFilters?.length
        ? { student: initialStudentFilters }
        : {}),
    },
    state.search,
    { studentId, staffId, parentId, classId, adminShiftId },
    calendarTimezone,
  );
  const combinedEntries = [
    ...filteredSessions.map((session) => ({
      kind: "session" as const,
      session,
      start: session.start_at ?? "",
    })),
    ...roundEvents.map((round) => ({
      kind: "round" as const,
      round,
      start: round.scheduledAt,
    })),
  ].sort(
    (a, b) =>
      ((Date.parse(a.start) || 0) - (Date.parse(b.start) || 0)) *
      (state.sortDirection === "desc" ? -1 : 1),
  );
  const displayEntries = hidePagination
    ? combinedEntries
    : limit
      ? combinedEntries.slice(0, limit)
      : combinedEntries.slice(
          (state.page - 1) * state.pageSize,
          state.page * state.pageSize,
        );
  const topicLogIds = state.visibleColumns.includes('topics') ? displayEntries.flatMap((entry) => {
    if (entry.kind !== 'session') return [];
    const id = tutorLogs[entry.session.id]?.id;
    return id ? [id] : [];
  }) : [];
  const { data: topicsByLog, isError: topicsFailed, isLoading: topicsLoading } = useSessionTopics(topicLogIds);

  const showTableChrome = !limit && !hideToolbar;
  const showPagination = !limit && !hidePagination;

  const handleCopySessionId = useCallback(
    async (id: string, displayText: string) => {
      const sanitizedDisplay = displayText.replace(/\]/g, "");
      await navigator.clipboard.writeText(
        `@[session:${id}:${sanitizedDisplay}]`,
      );
    },
    [],
  );

  // Loading state
  // Keep Display mounted while switching layouts or calendar ranges.
  if (isLoading && allSessions.length === 0 && !toolbarView) {
    return (
      <div className="space-y-4">
        {!limit && !hideToolbar && (
          <div className="flex justify-between items-center">
            <div className="relative w-64">
              <Search className="absolute left-2 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search sessions..."
                className="pl-8"
                disabled
              />
            </div>
          </div>
        )}

        <SkeletonTable rows={limit || 8} columns={6} />

        <div className="text-sm text-muted-foreground">Loading sessions...</div>
      </div>
    );
  }

  // Error state
  if (error && allSessions.length === 0) {
    return (
      <div className="text-red-500 p-4">
        Failed to load sessions. Please try again.
        <button
          onClick={() => refetch()}
          className="ml-2 text-blue-600 hover:text-blue-800 underline"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        fillHeight
          ? cn(
              "flex h-full min-h-0 flex-col",
              (showTableChrome || showPagination) && "gap-4",
            )
          : showTableChrome || showPagination
            ? "space-y-4"
            : undefined,
      )}
    >
      {showTableChrome && (
        <div
          className={cn("flex flex-col gap-2", fillHeight && "shrink-0 pt-1.5")}
        >
          <DataTableToolbar
            dateFilterTimezone={dateFilterTimezone}
            dateFilterTimezonesByLayout={{ table: tableTimezone, calendar: timezone }}
            displayedViewLayout={renderMode}
            keepViewLayout={!applySavedViewLayout}
            reapplySelectedView
            state={state}
            view={toolbarView && urlBackedLayout ? {
              ...toolbarView,
              onChange: (layout) => {
                if (layout !== "table" && layout !== "calendar") return;
                setViewLayout(layout, state.filters, sessionViewTimezone(layout, timezone));
              },
            } : toolbarView}
            onSearchChange={setSearch}
            onFiltersChange={(filters, options) => {
              for (const [key, bound] of Object.entries(relativeBounds.current)) {
                if (options?.manualDateKeys?.includes(key) || JSON.stringify(filters[key]) !== JSON.stringify(bound.resolved)) delete relativeBounds.current[key];
              }
              setFilters(filters, options);
            }}
            onSortChange={setSort}
            onGroupByChange={() => {}}
            onVisibleColumnsChange={setVisibleColumns}
            onSavedViewSelect={(view, settings) => {
              const display = getViewSettings(view.config);
              const source = { ...(display?.filters ?? view.config) };
              if (!display) {
                for (const alias of ["scheduled_at", "date", "created_at", "start_time"]) {
                  const raw = source[alias];
                  const token = raw?.[0];
                  if (typeof token !== "string") continue;
                  if (["$TODAY$", "$YESTERDAY$", "$TOMORROW$", "$THIS_WEEK$"].includes(token)) {
                    source.from = raw;
                    source.to = raw;
                  } else if (token === "$FUTURE$") source.from = raw;
                  else if (token === "$PAST$") source.to = raw;
                }
              }
              relativeBounds.current = {};
              for (const key of ["from", "to"]) {
                const raw = source[key];
                const hasMarker = Object.entries(source).some(([name, values]) => {
                  const marker = values[0];
                  return name.endsWith("__relative") && marker && typeof marker === "object"
                    && ((marker as Record<string, unknown>).fromKey === key || (marker as Record<string, unknown>).toKey === key);
                });
                if (hasMarker) continue;
                if (raw?.some((value) => typeof value === "string" && /^\$[A-Z0-9_+-]+\$$/.test(value))) {
                  const resolved = settings.filters[key];
                  if (resolved) relativeBounds.current[key] = { raw, resolved };
                }
              }
            }}
            onQuickFilterApply={(qf) => applyQuickFilter(
              qf, currentStaff?.id, sessionViewTimezone(getViewSettings(qf.config)?.layout ?? renderMode, timezone),
              urlBackedLayout ? Object.fromEntries(Object.entries(relativeBounds.current).map(([key, bound]) => [key, bound.raw])) : undefined,
            )}
            onReset={() => {
              relativeBounds.current = {};
              resetFilters();
            }}
            filterDefinitions={availableFilters}
            displayChoiceFilter={toolbarView || renderMode === "calendar"
              ? { key: "type", label: "Session type", layout: "calendar" }
              : undefined}
            viewContent={({ layout, filters, onChange }) => layout === "calendar" || (!toolbarView && renderMode === "calendar") ? (
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="text-sm text-muted-foreground">Calendar days</span>
                <div role="group" aria-label="Calendar days" className="flex gap-1">
                  {([1, 3, 7] as const).map((days) => (
                    <Button
                      key={days}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 rounded-full px-2.5 text-xs aria-pressed:bg-muted aria-pressed:text-foreground"
                      aria-pressed={calendarDays(filters) === days}
                      onClick={() => {
                        const next = { ...filters };
                        if (days === (initialCalendarMode === "day" ? 1 : 7)) delete next.calendar_days;
                        else next.calendar_days = [days];
                        onChange(next);
                      }}
                    >
                      {days} {days === 1 ? "day" : "days"}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            sortOptions={sortOptions}
            columnDefinitions={
              renderMode === "calendar"
                ? columnDefinitions.filter((column) =>
                    ["class", "staff", "students"].includes(column.key),
                  )
                : columnDefinitions
            }
            quickFilters={quickFilters}
            viewTarget="sessions"
            seedScope={studentId ? "student" : staffId ? "staff" : parentId ? "parent" : classId ? "class" : adminShiftId ? "admin-shift" : undefined}
            hideSearch={_hideSearch}
            filterSearchValues={{
              student: studentFilterSearch,
              staff: staffFilterSearch,
              subject: subjectFilterSearch,
            }}
            onFilterSearchChange={(filterKey, value) => {
              if (filterKey === "student") setStudentFilterSearch(value);
              if (filterKey === "staff") setStaffFilterSearch(value);
              if (filterKey === "subject") setSubjectFilterSearch(value);
            }}
            searchPlaceholder="Search sessions..."
            isLoading={isFetching}
          />
        </div>
      )}

      {roundError && !billingQueues?.length && (
        <p role="alert" className="text-sm text-destructive">
          Unable to load interview rounds. Refresh to try again.
        </p>
      )}
      <InterviewRoundInfoDialog
        round={selectedRound}
        onClose={() => setSelectedRound(null)}
      />
      {renderMode === "calendar" ? (
        <SessionsCalendarView
          onOpenSession={onOpenSession}
          renderSessionActions={isStudentAttendanceView && studentId ? (session) => (
            <SessionsTableRowStudentActions
              compact
              session={session}
              studentList={sessionStudents[session.id] ?? []}
              studentId={studentId}
              hasTutorLog={Boolean(tutorLogs[session.id])}
              classesById={classesById}
              allSessions={allSessions}
              sessionShortName={getShortSessionName({
                ...session,
                class: session.class_id ? classesById[session.class_id] : undefined,
              })}
              getClassShortDisplayName={getClassShortDisplayName}
              getShortSessionName={getShortSessionName}
              onOpenSession={onOpenSession}
              onUndoLogAbsenceStudent={onUndoLogAbsenceStudent}
              onRemoveStudentFromSession={onRemoveStudentFromSession}
              modals={modals}
              currentStaff={currentStaff}
              onCopySessionId={handleCopySessionId}
            />
          ) : undefined}
          initialDate={calendarFrom || calendarTo || initialCalendarDate}
          daysVisible={calendarDays(state.filters)}
          onRangeChange={changeCalendarRange}
          focusedStudentId={isStudentAttendanceView ? studentId : undefined}
          visibleProperties={isStudentAttendanceView
            ? [...state.visibleColumns, "staff", "students"]
            : state.visibleColumns}
          roundEvents={roundEvents}
          source={{
            sessions: filteredSessions,
            classesById,
            subjectsById,
            sessionStudents,
            sessionStaff,
            tutorLogs,
          }}
        />
      ) : (
        <>
          <div
            className={cn(
              "rounded-md border overflow-hidden",
              fillHeight &&
                "min-h-0 flex-1 overflow-auto [&>div]:overflow-visible",
            )}
          >
            <Table>
              <TableHeader
                className={cn(
                  fillHeight &&
                    "[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card",
                )}
              >
                <TableRow>
                  {state.visibleColumns.includes("date") && (
                    <TableHead
                      className="cursor-pointer"
                      onClick={() =>
                        setSort(
                          "start_at",
                          state.sortBy === "start_at" &&
                            state.sortDirection === "asc"
                            ? "desc"
                            : "asc",
                        )
                      }
                    >
                      Date
                      <ArrowUpDown
                        className={cn(
                          "ml-2 h-4 w-4 inline",
                          state.sortBy === "start_at"
                            ? "opacity-100"
                            : "opacity-40",
                        )}
                      />
                    </TableHead>
                  )}
                  {state.visibleColumns.includes("time") && (
                    <TableHead>Time</TableHead>
                  )}
                  {state.visibleColumns.includes("class") &&
                    !classId &&
                    !hideClassColumn &&
                    !hideTypeColumn && <TableHead>Subject</TableHead>}
                  {state.visibleColumns.includes("staff") &&
                    !isStudentAttendanceView &&
                    !isStaffAttendanceView && <TableHead>Staff</TableHead>}
                  {state.visibleColumns.includes("students") &&
                    !hideStudentsColumn &&
                    !isStudentAttendanceView &&
                    !isStaffAttendanceView && <TableHead>Students</TableHead>}
                  {state.visibleColumns.includes("planned_attendance") && (
                    <TableHead>Planned Attendance</TableHead>
                  )}
                  {state.visibleColumns.includes("actual_attendance") && (
                    <TableHead>Actual Attendance</TableHead>
                  )}
                  {isStudentAttendanceView &&
                    state.visibleColumns.includes("absence_treatment") && (
                      <TableHead>Absence Treatment</TableHead>
                    )}
                  {state.visibleColumns.includes("invoice") && (
                    <TableHead>Invoice</TableHead>
                  )}
                  {state.visibleColumns.includes("topics") && <TableHead>Topics</TableHead>}
                  {state.visibleColumns.includes("tutor_log") && (
                    <TableHead>Tutor Log</TableHead>
                  )}
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && allSessions.length === 0 ? (
                  <TableRow><TableCell colSpan={state.visibleColumns.length + 1} className="h-24 text-center">Loading sessions…</TableCell></TableRow>
                ) : displayEntries.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={state.visibleColumns.length + 1}
                      className="text-center h-24"
                    >
                      {state.search || Object.keys(state.filters).length > 0
                        ? "No sessions match your filters"
                        : "No sessions found"}
                    </TableCell>
                  </TableRow>
                ) : (
                  displayEntries.map((entry) =>
                    entry.kind === "round" ? (
                      <TableRow
                        key={`round:${entry.round.id}`}
                        className="cursor-pointer"
                        tabIndex={0}
                        onClick={() => setSelectedRound(entry.round)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedRound(entry.round);
                          }
                        }}
                        aria-label={`Interview round ${entry.round.name}`}
                      >
                        {state.visibleColumns.includes("date") && (
                          <TableCell>
                            {format(
                              new Date(entry.round.scheduledAt),
                              "EEE d MMM yyyy",
                            )}
                          </TableCell>
                        )}
                        {state.visibleColumns.includes("time") && (
                          <TableCell>
                            {format(
                              new Date(entry.round.scheduledAt),
                              "h:mm a",
                            )}{" "}
                            – {format(new Date(entry.round.endAt), "h:mm a")}
                          </TableCell>
                        )}
                        {state.visibleColumns.includes("class") &&
                          !classId &&
                          !hideClassColumn &&
                          !hideTypeColumn && (
                            <TableCell>
                              <span className="text-xs text-violet-600">
                                Interview
                              </span>
                              <p className="font-medium">{entry.round.name}</p>
                            </TableCell>
                          )}
                        {state.visibleColumns.includes("staff") &&
                          !isStudentAttendanceView &&
                          !isStaffAttendanceView && (
                            <TableCell>
                              {entry.round.tutors
                                .map((person) => person.name)
                                .join(", ")}
                            </TableCell>
                          )}
                        {state.visibleColumns.includes("students") &&
                          !hideStudentsColumn &&
                          !isStudentAttendanceView &&
                          !isStaffAttendanceView && (
                            <TableCell>
                              {entry.round.students
                                .map((person) => person.name)
                                .join(", ")}
                            </TableCell>
                          )}
                        {[
                          "planned_attendance",
                          "actual_attendance",
                          "absence_treatment",
                          "invoice",
                          "topics",
                          "tutor_log",
                        ]
                          .filter(
                            (key) =>
                              state.visibleColumns.includes(key) &&
                              (key !== "absence_treatment" ||
                                isStudentAttendanceView),
                          )
                          .map((key) => (
                            <TableCell key={key}>—</TableCell>
                          ))}
                        <TableCell>
                          <button
                            type="button"
                            className="text-primary underline"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedRound(entry.round);
                            }}
                          >
                            View interview
                          </button>
                        </TableCell>
                      </TableRow>
                    ) : (
                      ((session) => (
                        <SessionsTableRow
                          key={session.id}
                          session={session}
                          visibleColumns={state.visibleColumns}
                          classId={classId}
                          hideClassColumn={hideClassColumn}
                          hideTypeColumn={hideTypeColumn}
                          hideStudentsColumn={hideStudentsColumn}
                          hideBilling={hideBilling}
                          isStudentAttendanceView={isStudentAttendanceView}
                          isStaffAttendanceView={isStaffAttendanceView}
                          studentId={studentId}
                          staffId={staffId}
                          classesById={classesById}
                          subjectsById={subjectsById}
                          sessionStudents={sessionStudents}
                          sessionStaff={sessionStaff}
                          tutorLogs={tutorLogs}
                          topicsText={topicsFailed ? 'Unavailable' : topicsLoading ? 'Loading…' : topicsByLog?.[tutorLogs[session.id]?.id]?.join(', ')}
                          allSessions={allSessions}
                          formatDate={formatDate}
                          getTimeRange={getTimeRange}
                          getClassDisplayName={getClassDisplayName}
                          getClassShortDisplayName={getClassShortDisplayName}
                          onOpenSession={onOpenSession}
                          onOpenStudent={onOpenStudent}
                          onOpenStaff={onOpenStaff}
                          onUndoLogAbsenceStudent={onUndoLogAbsenceStudent}
                          onUndoLogAbsenceStaff={onUndoLogAbsenceStaff}
                          onRemoveStudentFromSession={
                            onRemoveStudentFromSession
                          }
                          onRemoveStaffFromSession={onRemoveStaffFromSession}
                          onRemoveParentFromSession={onRemoveParentFromSession}
                          modals={modals}
                          currentStaff={currentStaff}
                          onSessionClick={handleSessionClick}
                          onClassClick={handleClassClick}
                          onCopySessionId={handleCopySessionId}
                          uninvoicedSessionsStudentsIds={
                            uninvoicedSessionsStudentsIds
                          }
                          invoiceDetailsById={invoiceDetailsById}
                          invoicePreviewsBySessionId={previewsBySessionId}
                        />
                      ))(entry.session)
                    ),
                  )
                )}
              </TableBody>
            </Table>
          </div>

          {showPagination && (
            <TablePagination
              page={state.page}
              pageSize={state.pageSize}
              total={combinedEntries.length}
              isFetching={isFetching}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          )}
        </>
      )}

      {/* Class Modal */}
      {modals.selectedClassId && (
        <ViewClassModal
          classId={modals.selectedClassId}
          isOpen={modals.isClassModalOpen}
          onClose={modals.closeClassModal}
          onClassUpdated={refetch}
        />
      )}

      {/* Log Session Modal */}
      {currentStaff && modals.actionSessionId && (
        <LogSessionModal
          isOpen={modals.isLogSessionModalOpen}
          onClose={modals.closeLogSessionModal}
          currentStaffId={currentStaff.id}
          adminMode={true}
          initialSessionId={modals.actionSessionId ?? undefined}
          initialSessionKind={modals.logSessionInitialKind}
        />
      )}

      {/* Log Student Absence Dialog (student attendance view) */}
      {currentStaff && modals.studentAbsenceSessionId && studentId && (
        <LogAbsenceDialog
          isOpen={modals.isLogAbsenceDialogOpen}
          onClose={modals.closeLogAbsenceDialog}
          staffId={currentStaff.id}
          initialStudentId={studentId}
          initialSessionId={modals.studentAbsenceSessionId}
          allowPastSessions={true}
        />
      )}

      {/* Log Staff Absence Dialog (staff attendance view) */}
      {currentStaff && modals.staffAbsenceSessionId && staffId && (
        <LogStaffAbsenceDialog
          isOpen={modals.isLogStaffAbsenceDialogOpen}
          onClose={modals.closeLogStaffAbsenceDialog}
          staffId={currentStaff.id}
          initialStaffId={staffId}
          initialSessionId={modals.staffAbsenceSessionId}
          allowPastSessions={true}
        />
      )}

      {/* Edit Tutor Log Modal */}
      {modals.selectedTutorLogId && (
        <EditTutorLogDialog
          tutorLogId={modals.selectedTutorLogId}
          isOpen={modals.isEditTutorLogModalOpen}
          onClose={modals.closeEditTutorLogModal}
          onTutorLogUpdated={refetch}
        />
      )}
    </div>
  );
}

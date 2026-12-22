"use client";

import { createContext, useContext, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  filterQueryCandidates, getViewSettings, isFilterMetadata, resolveQuickFilterPlaceholders,
  type DisplaySettings, type Enums, type SavedView,
} from "@altitutor/shared";
import { selectedFilterMatchesValue, useCalendarTimezones } from "@altitutor/ui";
import { utcToAdelaideDate } from "@/features/bookings/utils/dateTimeHelpers";
import { loadBillingCharges } from "@/features/billing/api/workQueues";
import { countMailboxThreads } from "@/features/email/api/client";
import { usePaneNavigation } from "@/shared/hooks/usePaneNavigation";
import { useConversationList } from "@/features/messages/api/queries";
import { matchesConversationListItem } from "@/features/messages/utils/conversationListQuery";
import { reconciliationApi } from "@/features/reconciliation/api/reconciliation";
import { useSessionsTable } from "@/features/sessions/hooks/useSessionsTable";
import { useInterviewRoundEvents } from "@/features/sessions/hooks/useInterviewRoundEvents";
import { filterInterviewRoundEvents } from "@/features/sessions/utils/interviewRoundEvents";
import { sessionViewTimezone } from "@/features/sessions/utils/sessionViewTimezone";
import { adminShiftsApi } from "@/features/admin-shifts/api/admin-shifts";
import { billingApi } from "@/features/billing/api/billing";
import type { InvoiceRow } from "@/features/billing/api/billing";
import { useClassesMinimalPaginated } from "@/features/classes/hooks/useClassesQuery";
import { issuesApi } from "@/features/issues/api/issues";
import { parentsApi } from "@/features/parents/api/parents";
import { projectsApi } from "@/features/projects/api/projects";
import { staffApi } from "@/features/staff/api/staff";
import { useStudentDirectory } from "@/features/students/hooks/useStudentDirectory";
import { subjectsApi } from "@/features/subjects/api";
import { tasksApi } from "@/features/tasks/api/tasks";
import { topicsApi } from "@/features/topics/api/topics";
import type { IssueFilters } from "@/features/issues/types";
import type { ProjectFilters } from "@/features/projects/types";
import type { TaskFilters } from "@/features/tasks/types";
import { RedCountBadge } from "@/shared/components/RedCountBadge";

type Filters = Record<string, unknown[]>;

export const ViewCountReportContext = createContext<((count: number | undefined) => void) | null>(null);

export function ViewCount({ name, count }: { name: string; count?: number }) {
  const report = useContext(ViewCountReportContext);
  useEffect(() => { report?.(count); }, [report, count]);
  return report || count === undefined ? null : <RedCountBadge count={count} tooltip={name} className="ml-1.5" />;
}

async function countMatching<T>(
  load: (page: { offset: number; limit: number }) => Promise<T[]>,
  matches: (item: T) => boolean,
) {
  const limit = 200;
  let count = 0;
  for (let offset = 0; ; offset += limit) {
    const page = await load({ offset, limit });
    count += page.filter(matches).length;
    if (page.length < limit) return count;
  }
}

function matchesFilters(filters: Filters, getValue: (key: string) => unknown) {
  return Object.entries(filters).every(([key, selected]) =>
    isFilterMetadata(key) || selectedFilterMatchesValue(selected, getValue(key), filters[`${key}__operator`]?.[0]),
  );
}

const strings = (values?: unknown[]) => values?.map(String);

function loadCount(target: string, filters: Filters, folder?: string) {
  const candidates = filterQueryCandidates(filters);
  switch (target) {
    case "tasks":
      return countMatching(
        (page) => tasksApi.list(candidates as TaskFilters, page),
        (task) => matchesFilters(filters, (key) => {
          switch (key) {
            case "assignee": return task.assigned_to ?? "__null__";
            case "unlinked": return task.issue_id || task.project_id ? "linked" : "none";
            case "link_entity": return task.issue_id ?? task.project_id;
            case "priority": return task.priority ?? 0;
            default: return task[key as keyof typeof task];
          }
        }),
      );
    case "projects":
      return countMatching(
        (page) => projectsApi.list(candidates as ProjectFilters, page),
        (project) => matchesFilters(filters, (key) => {
          switch (key) {
            case "lead": return project.project_lead_id ? "assigned" : "unassigned";
            case "member": return project.members?.map((person) => person.id);
            case "priority": return project.priority ?? 0;
            default: return project[key as keyof typeof project];
          }
        }),
      );
    case "issues":
      return countMatching(
        (page) => issuesApi.list(candidates as IssueFilters, page),
        (issue) => matchesFilters(filters, (key) => issue[key as keyof typeof issue]),
      );
    case "parents":
      return parentsApi.list({ limit: 1 }).then((result) => result.total);
    case "staff":
      return staffApi.listMinimal({
        roles: strings(filters.role), statuses: strings(filters.status), subjectIds: strings(filters.subject), limit: 1,
      }).then((result) => result.total);
    case "subjects":
      return subjectsApi.list({
        curriculums: filters.curriculum as Enums<"subject_curriculum">[] | undefined,
        disciplines: filters.discipline as Enums<"subject_discipline">[] | undefined,
        yearLevels: filters.yearLevel?.map(Number), limit: 1,
      }).then((result) => result.total);
    case "topics":
      return topicsApi.search({ subjectIds: strings(filters.subject), rootOnly: true, limit: 1 }).then((result) => result.total);
    case "admin-shifts":
      return adminShiftsApi.listMinimal({
        statuses: strings(filters.status), daysOfWeek: filters.day?.map(Number), limit: 1,
      }).then((result) => result.total);
    case "invoices":
      return billingApi.listInvoices({
        statuses: filters.status as InvoiceRow["status"][] | undefined,
        studentIds: strings(filters.student), from: strings(filters.from)?.[0], to: strings(filters.to)?.[0],
        unpaidOnly: filters.payment?.includes("unpaid"), limit: 1,
      }).then((result) => result.total);
    case "email":
      return countMailboxThreads({ folder, assignee: strings(filters.assignee)?.join(","), from: strings(filters.from)?.join(",") });
    case "billing-charges":
      return loadBillingCharges().then((rows) => rows.filter((row) =>
        (!filters.reason?.length || filters.reason.includes(row.reason)) &&
        matchesBillingDateAndStudent(filters, row.student_id, row.session_start_at),
      ).length);
    case "billing-adjustments":
      return reconciliationApi.getSessionBillingAdjustmentIssues().then((rows) => rows.filter((row) =>
        (!filters.status?.length || filters.status.includes(row.status)) &&
        matchesBillingDateAndStudent(filters, row.student_id, row.session_start_at || row.created_at),
      ).length);
    default:
      return Promise.resolve(undefined);
  }
}

function matchesBillingDateAndStudent(filters: Filters, studentId: string, date: string) {
  const day = utcToAdelaideDate(date);
  return (!filters.student?.length || filters.student.includes(studentId))
    && (!filters.from?.length || day >= String(filters.from[0]))
    && (!filters.to?.length || day <= String(filters.to[0]));
}

function MessagesCount({ name, filters, staffId }: { name: string; filters: Filters; staffId?: string }) {
  const { data } = useConversationList();
  return <ViewCount name={name} count={data?.filter((item) => matchesConversationListItem(item, { filters, search: "", staffId: staffId ?? null })).length} />;
}

function SessionCount({ name, settings, staffId, layout }: { name: string; settings: DisplaySettings; staffId?: string; layout?: string }) {
  const effectiveLayout = layout ?? settings.layout;
  const calendar = effectiveLayout === "calendar";
  const { timezone } = useCalendarTimezones(calendar);
  const filters = resolveQuickFilterPlaceholders(settings.filters, staffId, sessionViewTimezone(effectiveLayout, timezone));
  const calendarTimezone = calendar ? timezone : undefined;
  const { pathname } = usePaneNavigation();
  const isSidebar = useContext(ViewCountReportContext) !== null;
  const [, entity, id] = isSidebar ? [] : pathname.split("/");
  const scope = entity === "students" ? { studentId: id } : entity === "staff" ? { staffId: id } : entity === "parents" ? { parentId: id } : entity === "classes" ? { classId: id } : {};
  const { filteredSessions, isLoading, error } = useSessionsTable({
    ...scope,
    timezone: calendarTimezone,
    exhaustPages: true,
    state: { filters, search: "", groupBy: null, page: 1, pageSize: 1, sortBy: "start_at", sortDirection: "asc", visibleColumns: [] },
  });
  const { data: rounds, isLoading: roundsLoading, error: roundsError } = useInterviewRoundEvents(
    strings(filters.from)?.[0], strings(filters.to)?.[0], !filters.reconciliation?.length && !scope.parentId && !scope.classId,
    calendarTimezone,
  );
  const roundFilters = Object.fromEntries(Object.entries(filters).map(([key, values]) => [key, values.map(String)]));
  const matchingRounds = filters.reconciliation?.length ? [] : filterInterviewRoundEvents(rounds ?? [], roundFilters, "", scope, calendarTimezone);
  return <ViewCount name={name} count={isLoading || error || roundsLoading || roundsError ? undefined : filteredSessions.length + matchingRounds.length} />;
}

function ClassCount({ name, filters }: { name: string; filters: Filters }) {
  const { data, isPlaceholderData } = useClassesMinimalPaginated({
    unassignedOnly: filters.staffing?.includes("unassigned"),
    daysOfWeek: filters.day?.map(Number),
    subjectIds: strings(filters.subject),
    studentIds: strings(filters.student),
    staffIds: strings(filters.staff),
    pageSize: 1,
  });
  return <ViewCount name={name} count={isPlaceholderData ? undefined : data?.total} />;
}

function StudentCount({ name, filters }: { name: string; filters: Filters }) {
  const { data, isPlaceholderData } = useStudentDirectory({
    filters, search: "", searchFields: ["name"], page: 1, pageSize: 1,
    sortBy: null, sortDirection: "asc", groupBy: null,
  });
  return <ViewCount name={name} count={isPlaceholderData ? undefined : data?.total} />;
}

function ListCount({ view, filters }: { view: SavedView; filters: Filters }) {
  const { searchParams } = usePaneNavigation();
  const isSidebar = useContext(ViewCountReportContext) !== null;
  const folder = view.target_entity === "email" && !isSidebar ? searchParams.get("folder") ?? undefined : undefined;
  const { data } = useQuery({
    queryKey: [view.target_entity, "saved-view-count", filters, folder],
    queryFn: async () => (await loadCount(view.target_entity, filters, folder)) ?? null,
    staleTime: 30_000,
  });
  return <ViewCount name={view.name} count={data ?? undefined} />;
}

export function ConfiguredViewCount({ view, staffId, layout }: { view: SavedView; staffId?: string; layout?: string }) {
  const settings = getViewSettings(view.config);
  if (!settings) return null;
  if (view.target_entity === "sessions") return <SessionCount name={view.name} settings={settings} staffId={staffId} layout={layout} />;
  const filters = resolveQuickFilterPlaceholders(settings.filters, staffId);
  if (view.target_entity === "messages") return <MessagesCount name={view.name} filters={filters} staffId={staffId} />;
  if (view.target_entity === "classes") return <ClassCount name={view.name} filters={filters} />;
  if (view.target_entity === "students") return <StudentCount name={view.name} filters={filters} />;
  return <ListCount view={view} filters={filters} />;
}

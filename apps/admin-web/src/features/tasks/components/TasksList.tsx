"use client";
import { TaskCard } from "./TaskCard";
import { CreateTaskDialog } from "./CreateTaskDialog";

import React, {
  useState,
  useMemo,
  useCallback,
  useLayoutEffect,
  useRef,
  useEffect,
} from "react";
import { createRoot } from "react-dom/client";
import tippy, { type Instance as TippyInstance } from "tippy.js";
import {
  EntityCollection,
  type KanbanColumnDef,
  EntityListAddRow,
  type EntityListPillColumn,
  type EntityListStatusColumn,
  type EntityListAddRowRenderProps,
} from "@altitutor/ui";
import { AdminRichTextEditorWithImages } from "@/features/rich-text-images";
import { useTasks } from "../api/queries";
import { useUpdateTask, useCreateTask } from "../api/mutations";
import { useStaffSearch } from "../hooks/useStaffSearch";
import { useTaskSearch, type TaskSearchResult } from "../hooks/useTaskSearch";
import { useCurrentStaff } from "@/shared/hooks";
import { useMentionSuggestions } from "@/shared/hooks/useMentionSuggestions";
import { useIssues } from "@/features/issues/api/queries";
import { useProjects } from "@/features/projects/api/queries";
import { EditTaskDialog } from "./EditTaskDialog";
import {
  TaskAssigneeEntityPill,
  TaskPriorityEntityPill,
  TaskEstimateEntityPill,
  TaskLinkEntityPill,
  TaskIssueEntityPill,
  TaskProjectEntityPill,
} from "./fields/TaskEntityPills";
import { TaskDueDateEntityPill } from "./fields/TaskDueDateEntityPill";
import {
  getStatusLabel,
  getStatusIconColor,
  getPriorityLabel,
  getEstimateLabel,
  ESTIMATE_OPTIONS,
  TASK_STATUS_OPTIONS,
} from "../utils/taskUtils";
import type { TaskWithAssignee } from "../types";
import type {
  TaskStatus,
  TaskPriority,
  TaskFilters,
  TaskUpdate,
  TaskFormData,
} from "../types";
import { cn } from "@/shared/utils";
import { formatShortDate } from "@/shared/utils/datetime";
import {
  Clock,
  Circle,
  CheckCircle,
  Eye,
  CheckSquare,
  Loader2,
} from "lucide-react";
import { useQuickFilters } from "@/features/quick-filters/hooks/useQuickFilters";
import {
  getViewSettings,
  resolveQuickFilterPlaceholders,
  type QuickFilter,
} from "@altitutor/shared";
import { useEntityListTableState } from "@/shared/hooks/useEntityListTableState";

const TASK_FILTER_KEYS = [
  "status",
  "assignee",
  "priority",
  "estimate",
  "due_date",
  "issue_id",
  "project_id",
  "unlinked",
] as const;

const STATUS_OPTIONS: { value: TaskStatus; label: string }[] = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in_progress", label: "In Progress" },
  { value: "in_review", label: "In Review" },
  { value: "done", label: "Done" },
];

const PRIORITY_OPTIONS: { value: TaskPriority; label: string }[] = [
  { value: 0, label: "No priority" },
  { value: 1, label: "Urgent" },
  { value: 2, label: "High" },
  { value: 3, label: "Medium" },
  { value: 4, label: "Low" },
];

/** Inner content for the task link dropdown - rendered into an imperative container to avoid React/Tippy DOM ownership conflict. */
function TaskLinkDropdownContent({
  tasks,
  isLoading,
  selectedIndex,
  setSelectedIndex,
  onSelect,
  getStatusLabel,
}: {
  tasks: TaskSearchResult[];
  isLoading: boolean;
  selectedIndex: number;
  setSelectedIndex: (idx: number) => void;
  onSelect: (taskId: string) => void;
  getStatusLabel: (status: string) => string;
}) {
  return (
    <div
      role="listbox"
      className="bg-popover border rounded-lg shadow-lg min-w-[240px] max-w-[400px] flex flex-col pointer-events-auto"
      onMouseDown={(e) => e.preventDefault()}
    >
      {isLoading && (
        <div className="flex items-center justify-center p-4">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      )}
      {!isLoading && tasks.length > 0 && (
        <>
          <div className="px-3 py-1.5 text-xs font-semibold text-muted-foreground uppercase flex items-center gap-2 shrink-0">
            <CheckSquare className="h-3 w-3" />
            Link existing task
          </div>
          <div className="overflow-y-auto overscroll-contain max-h-[280px] py-1">
            {tasks.map((task, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={task.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={cn(
                    "w-full flex items-start gap-3 px-3 py-2 rounded-md cursor-pointer transition-colors text-left",
                    isSelected
                      ? "bg-muted"
                      : "hover:bg-muted",
                  )}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelect(task.id);
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <CheckSquare className="h-4 w-4 text-muted-foreground mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0 text-left">
                    <div className="font-medium text-sm">
                      {task.title || "Untitled"}
                    </div>
                    {task.status && (
                      <div className="text-xs text-muted-foreground">
                        {getStatusLabel(task.status)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** Autocomplete dropdown for linking an existing task to the current issue/project. Uses Tippy for positioning (flip, scroll) like mention suggestions. */
function TaskLinkAutocomplete({
  inputRef,
  tasks,
  isLoading,
  onSelect,
  onClose,
  getStatusLabel,
  showDropdown,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  tasks: TaskSearchResult[];
  isLoading: boolean;
  onSelect: (taskId: string) => void;
  onClose: () => void;
  getStatusLabel: (status: string) => string;
  showDropdown: boolean;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const tippyInstanceRef = useRef<TippyInstance | null>(null);
  const rootRef = useRef<ReturnType<typeof createRoot> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (tasks.length > 0) setSelectedIndex(0);
  }, [tasks.length]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input || !showDropdown || tasks.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowDown") {
        setSelectedIndex((prev) => Math.min(prev + 1, tasks.length - 1));
      } else if (e.key === "ArrowUp") {
        setSelectedIndex((prev) => Math.max(prev - 1, 0));
      } else if (e.key === "Enter" && tasks[selectedIndex]) {
        onSelect(tasks[selectedIndex].id);
      } else if (e.key === "Escape") {
        onClose();
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    input.addEventListener("keydown", handleKeyDown);
    return () => input.removeEventListener("keydown", handleKeyDown);
  }, [inputRef, showDropdown, tasks, selectedIndex, onSelect, onClose]);

  useLayoutEffect(() => {
    if (!showDropdown || !inputRef?.current) {
      if (tippyInstanceRef.current) {
        tippyInstanceRef.current.destroy();
        tippyInstanceRef.current = null;
      }
      if (rootRef.current && containerRef.current) {
        const root = rootRef.current;
        rootRef.current = null;
        containerRef.current = null;
        queueMicrotask(() => {
          root.unmount();
        });
      }
      return;
    }

    const input = inputRef.current;
    const container = document.createElement("div");
    containerRef.current = container;

    const root = createRoot(container);
    rootRef.current = root;
    root.render(
      <TaskLinkDropdownContent
        tasks={tasks}
        isLoading={isLoading}
        selectedIndex={selectedIndex}
        setSelectedIndex={setSelectedIndex}
        onSelect={onSelect}
        getStatusLabel={getStatusLabel}
      />,
    );

    tippyInstanceRef.current = tippy(input as Element, {
      content: container,
      appendTo: () => {
        const dialog = input.closest('[role="dialog"]');
        return dialog ?? document.body;
      },
      showOnCreate: true,
      interactive: true,
      trigger: "manual",
      placement: "bottom-start",
      arrow: false,
      offset: [0, 4],
      getReferenceClientRect: () => {
        const rect = input.getBoundingClientRect();
        const style = input.ownerDocument.defaultView?.getComputedStyle(input);
        const paddingLeft = style ? parseFloat(style.paddingLeft) || 0 : 0;
        return new DOMRect(
          rect.left + paddingLeft,
          rect.top,
          rect.width - paddingLeft,
          rect.height,
        );
      },
    });

    return () => {
      if (tippyInstanceRef.current) {
        tippyInstanceRef.current.destroy();
        tippyInstanceRef.current = null;
      }
      if (rootRef.current && containerRef.current) {
        const root = rootRef.current;
        rootRef.current = null;
        containerRef.current = null;
        queueMicrotask(() => {
          root.unmount();
        });
      }
    };
  }, [
    showDropdown,
    inputRef,
    tasks,
    isLoading,
    selectedIndex,
    setSelectedIndex,
    onSelect,
    getStatusLabel,
  ]);

  useLayoutEffect(() => {
    if (!showDropdown || !rootRef.current || !containerRef.current) return;

    rootRef.current.render(
      <TaskLinkDropdownContent
        tasks={tasks}
        isLoading={isLoading}
        selectedIndex={selectedIndex}
        setSelectedIndex={setSelectedIndex}
        onSelect={onSelect}
        getStatusLabel={getStatusLabel}
      />,
    );
  }, [showDropdown, tasks, isLoading, selectedIndex, onSelect, getStatusLabel]);

  return null;
}

/** Add row that shows task-search autocomplete when typing; on select, links task to issue/project. */
function TaskListAddRowWithSearch({
  addRowProps,
  issueId,
  projectId,
  linkedTaskIds,
  onLinkTask,
}: {
  addRowProps: EntityListAddRowRenderProps<TaskWithAssignee>;
  issueId?: string;
  projectId?: string;
  linkedTaskIds: string[];
  onLinkTask: (taskId: string) => void;
}) {
  const { addName, setAddName, inputRef } = addRowProps;

  const { tasks, isLoading } = useTaskSearch(
    addName,
    !!(issueId || projectId),
    {
      excludeLinked: true,
    },
  );
  const suggestions = useMemo(
    () => tasks.filter((t) => !linkedTaskIds.includes(t.id)),
    [tasks, linkedTaskIds],
  );

  const showAutocomplete =
    addName.trim() !== "" && (suggestions.length > 0 || isLoading);

  const handleSelect = useCallback(
    (taskId: string) => {
      onLinkTask(taskId);
      setAddName("");
    },
    [onLinkTask, setAddName],
  );

  return (
    <>
      <EntityListAddRow {...addRowProps} />
      <TaskLinkAutocomplete
        inputRef={inputRef}
        tasks={suggestions}
        isLoading={isLoading}
        showDropdown={showAutocomplete}
        onSelect={handleSelect}
        onClose={() => setAddName("")}
        getStatusLabel={(s) => getStatusLabel(s as TaskStatus)}
      />
    </>
  );
}

export function TasksList({
  issueId,
  projectId,
  compact = false,
  hideToolbar = false,
  embedView,
  showAssigneePill = true,
  showIssuePill = true,
  showProjectPill = true,
  showLinkPill = true,
  noPadding = true,
  layout = "list",
  defaultFilters,
}: {
  layout?: "list" | "board";
  issueId?: string;
  projectId?: string;
  compact?: boolean;
  hideToolbar?: boolean;
  embedView?: {
    groupBy?: string | null;
    sortBy?: string;
    sortDirection?: "asc" | "desc";
  };
  showAssigneePill?: boolean;
  showIssuePill?: boolean;
  showProjectPill?: boolean;
  showLinkPill?: boolean;
  noPadding?: boolean;
  /** Initial filter values (e.g. dashboard: my tasks + todo/in progress) */
  defaultFilters?: Record<string, unknown[]>;
} = {}) {
  const embedLocked = hideToolbar && embedView != null;
  const isLinkedTaskList = Boolean(issueId || projectId);
  const showInlineAddRow = !hideToolbar || isLinkedTaskList;

  const {
    committedViewHref,
    defaultViewSettings,
    visiblePillKeys,
    setVisiblePillKeys,
    applyQuickFilter,
    filters,
    setFilters,
    search,
    setSearch,
    groupBy,
    setGroupBy,
    sortBy,
    sortDirection,
    handleSortChange,
  } = useEntityListTableState({
    defaultFilters: defaultFilters ?? {},
    defaultSort: embedLocked
      ? {
          field: embedView?.sortBy ?? "priority",
          direction: embedView?.sortDirection ?? "asc",
        }
      : { field: "priority", direction: "asc" },
    defaultGroupBy: embedLocked ? (embedView?.groupBy ?? null) : "status",
    filterKeys: [...TASK_FILTER_KEYS],
    skipUrlSync: embedLocked || isLinkedTaskList,
  });

  const effectiveFilters = useMemo(
    () => ({
      ...filters,
      ...(issueId ? { issue_id: [issueId as unknown] } : {}),
      ...(projectId ? { project_id: [projectId as unknown] } : {}),
      search,
    }),
    [filters, issueId, projectId, search],
  );

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);

  const { data: currentStaff } = useCurrentStaff();
  const currentStaffId = currentStaff?.id;

  const { data: quickFilters = [] } = useQuickFilters("tasks", undefined, !isLinkedTaskList);
  const includeLinkedView = (view: QuickFilter) => {
    const filters = getViewSettings(view.config)?.filters ?? view.config;
    return !filters.unlinked?.includes("none");
  };
  const { data: issues = [] } = useIssues();
  const { data: projects = [] } = useProjects();

  const handleApplyQuickFilter = useCallback(
    (qf: QuickFilter) => {
      if (getViewSettings(qf.config)) {
        applyQuickFilter(qf, currentStaffId);
        return;
      }
      const resolved = resolveQuickFilterPlaceholders(
        qf.config,
        currentStaffId,
      );

      if (resolved.assigned_to && !resolved.assignee) {
        resolved.assignee = resolved.assigned_to;
        delete resolved.assigned_to;
      }
      if (resolved.assignedTo && !resolved.assignee) {
        resolved.assignee = resolved.assignedTo;
        delete resolved.assignedTo;
      }

      setFilters(resolved);
    },
    [currentStaffId, setFilters, applyQuickFilter],
  );

  const { data: tasks = [], isLoading } = useTasks(
    effectiveFilters as TaskFilters,
  );
  const filteredTasks = useMemo(() => tasks, [tasks]);

  const updateTask = useUpdateTask();
  const createTask = useCreateTask();
  const mentionSuggestions = useMentionSuggestions();

  const handleStatusChange = useCallback(
    (task: TaskWithAssignee, value: TaskStatus) => {
      const updates: { status: TaskStatus; completed_by?: string | null } = {
        status: value,
      };
      if (value === "done") {
        updates.completed_by = currentStaff?.id ?? null;
      }
      updateTask.mutate({ id: task.id, updates });
    },
    [updateTask, currentStaff?.id],
  );

  const handlePriorityChange = useCallback(
    (task: TaskWithAssignee, value: TaskPriority) => {
      updateTask.mutate({ id: task.id, updates: { priority: value } });
    },
    [updateTask],
  );

  const handleEstimateChange = useCallback(
    (task: TaskWithAssignee, value: number | null) => {
      updateTask.mutate({ id: task.id, updates: { estimate: value } });
    },
    [updateTask],
  );

  const handleDueDateChange = useCallback(
    (task: TaskWithAssignee, dueDate: string | null) => {
      updateTask.mutate({ id: task.id, updates: { due_date: dueDate } });
    },
    [updateTask],
  );

  const handleAssigneeChange = useCallback(
    (task: TaskWithAssignee, staffId: string | null) => {
      updateTask.mutate({ id: task.id, updates: { assigned_to: staffId } });
    },
    [updateTask],
  );

  const handleIssueChange = useCallback(
    (task: TaskWithAssignee, nextIssueId: string | null) => {
      updateTask.mutate({
        id: task.id,
        updates: {
          issue_id: nextIssueId,
          project_id: nextIssueId ? null : task.project_id,
        },
      });
    },
    [updateTask],
  );

  const handleProjectChange = useCallback(
    (task: TaskWithAssignee, nextProjectId: string | null) => {
      updateTask.mutate({
        id: task.id,
        updates: {
          project_id: nextProjectId,
          issue_id: nextProjectId ? null : task.issue_id,
        },
      });
    },
    [updateTask],
  );

  const handleLinkTaskFromSearch = useCallback(
    (taskId: string) => {
      if (issueId) {
        updateTask.mutate({
          id: taskId,
          updates: { issue_id: issueId, project_id: null },
        });
      } else if (projectId) {
        updateTask.mutate({
          id: taskId,
          updates: { project_id: projectId, issue_id: null },
        });
      }
    },
    [issueId, projectId, updateTask],
  );


  const handleAdd = useCallback(
    async (
      data: { name: string; description?: string } & Record<string, unknown>,
    ) => {
      const createdTask = await createTask.mutateAsync({
        title: data.name,
        description: data.description,
        status: (data.status as TaskStatus) || "todo",
        assigned_to: data.assignee as string | null,
        priority: data.priority as number | null,
        estimate: (data.estimate as number | null) ?? null,
        due_date: (data.due_date as string | null) ?? null,
        issue_id: issueId || null,
        project_id: projectId || null,
        created_by: currentStaff?.id ?? null,
      });

      // Enforce scoped linkage in project task tabs even if upstream add payload changes.
      if (projectId && createdTask.project_id !== projectId) {
        updateTask.mutate({
          id: createdTask.id,
          updates: { project_id: projectId, issue_id: null },
        });
      }
    },
    [
      createTask,
      updateTask,
      issueId,
      projectId,
      currentStaff?.id,
    ],
  );

  const statusColumn: EntityListStatusColumn<TaskWithAssignee, TaskStatus> = {
    key: "status",
    label: "Status",
    getValue: (t) => t.status as TaskStatus,
    defaultValue: "todo",
    filterable: true,
    options: STATUS_OPTIONS.map((opt) => ({
      ...opt,
      icon:
        opt.value === "backlog"
          ? Circle
          : opt.value === "todo"
            ? Circle
            : opt.value === "in_progress"
              ? Clock
              : opt.value === "in_review"
                ? Eye
                : CheckCircle,
    })),
    renderBubble: (value, collapsed) => {
      const label = getStatusLabel(value);
      const iconColor = getStatusIconColor(value);
      const Icon =
        value === "backlog"
          ? Circle
          : value === "todo"
            ? Circle
            : value === "in_progress"
              ? Clock
              : value === "in_review"
                ? Eye
                : CheckCircle;

      if (collapsed) {
        return <Icon className={cn("h-3 w-3", iconColor)} />;
      }

      return (
        <span
          className={cn("inline-flex items-center gap-1.5 text-xs", iconColor)}
        >
          <Icon className="h-3 w-3" />
          {label}
        </span>
      );
    },
    onStatusChange: handleStatusChange,
  };

  const { staff: staffList } = useStaffSearch("", true);

  const assigneeFilterOptions = useMemo(
    () =>
      [{ value: "__null__", label: "Unassigned" }, ...staffList.map((s) => ({
        value: s.id as unknown,
        label: `${s.first_name} ${s.last_name}`,
      }))],
    [staffList],
  );

  const issueFilterOptions = useMemo(
    () =>
      issues.map((issue) => ({
        value: issue.id as unknown,
        label: issue.name || "Untitled issue",
      })),
    [issues],
  );

  const projectFilterOptions = useMemo(
    () =>
      projects.map((project) => ({
        value: project.id as unknown,
        label: project.name || "Untitled project",
      })),
    [projects],
  );

  // Add row passes addValues (no id); only call update mutations for existing tasks
  const isExistingTask = (item: TaskWithAssignee) =>
    typeof (item as { id?: string }).id === "string";

  // Default assignee to current user (dashboard and project/issue dialogs, same as CreateTaskDialog)
  const defaultAssignee = currentStaffId ?? null;

  const rightPills: EntityListPillColumn<TaskWithAssignee, unknown>[] = useMemo(
    () => [
      ...(showAssigneePill
        ? [
            {
              key: "assignee",
              label: "Assignee",
              visibleByDefault: true,
              getValue: (t: TaskWithAssignee) => t.assigned_to ?? null,
              defaultValue: defaultAssignee,
              filterOptions: assigneeFilterOptions,
              groupable: true,
              sortable: false,
              filterable: true,
              renderPill: (
                item: TaskWithAssignee,
                onChange: (value: unknown) => void,
                collapsed?: boolean,
              ) => (
                <TaskAssigneeEntityPill
                  task={item}
                  staffList={staffList}
                  collapsed={collapsed}
                  onChange={(id) => {
                    if (isExistingTask(item)) handleAssigneeChange(item, id);
                    onChange(id);
                  }}
                />
              ),
            } as EntityListPillColumn<TaskWithAssignee, unknown>,
          ]
        : []),
      ...(showLinkPill
        ? [
            {
              key: "link_entity",
              label: "Link",
              visibleByDefault: true,
              getValue: (t: TaskWithAssignee) =>
                t.issue_id ?? t.project_id ?? null,
              defaultValue: null,
              groupable: false,
              sortable: false,
              filterable: false,
              renderPill: (
                item: TaskWithAssignee,
                _onChange: (value: unknown) => void,
                collapsed?: boolean,
              ) => isExistingTask(item) ? (
                <TaskLinkEntityPill
                  issue={item.issue ?? null}
                  project={item.project ?? null}
                  issues={issues}
                  projects={projects}
                  onChange={(link) => {
                    updateTask.mutate({ id: item.id, updates: {
                      issue_id: link?.type === "issue" ? link.id : null,
                      project_id: link?.type === "project" ? link.id : null,
                    } });
                  }}
                  collapsed={collapsed}
                />
              ) : null,
            } as EntityListPillColumn<TaskWithAssignee, unknown>,
          ]
        : []),
      ...(!isLinkedTaskList
        ? [
            {
              key: "unlinked",
              label: "Link",
              visibleByDefault: false,
              filterOnly: true,
              getValue: (t: TaskWithAssignee) =>
                t.issue_id || t.project_id ? "linked" : "none",
              defaultValue: null,
              filterOptions: [
                {
                  value: "none" as unknown,
                  label: "Not linked to an issue or project",
                },
              ],
              groupable: false,
              sortable: false,
              filterable: true,
              renderPill: () => null,
            } as EntityListPillColumn<TaskWithAssignee, unknown>
          ]
        : []),
      ...(showIssuePill
        ? [
            {
              key: "issue_id",
              label: "Issue",
              visibleByDefault: false,
              getValue: (t: TaskWithAssignee) => t.issue_id ?? null,
              defaultValue: null,
              filterOptions: issueFilterOptions,
              groupable: true,
              sortable: false,
              filterable: true,
              filterSearchable: true,
              renderPill: (
                item: TaskWithAssignee,
                onChange: (value: unknown) => void,
                collapsed?: boolean,
              ) => (
                <TaskIssueEntityPill
                  issue={item.issue ?? null}
                  issues={issues.map((i) => ({ id: i.id, name: i.name }))}
                  collapsed={collapsed}
                  onChange={(nextIssueId) => {
                    if (isExistingTask(item))
                      handleIssueChange(item, nextIssueId);
                    onChange(nextIssueId);
                  }}
                />
              ),
            } as EntityListPillColumn<TaskWithAssignee, unknown>,
          ]
        : []),
      ...(showProjectPill
        ? [
            {
              key: "project_id",
              label: "Project",
              visibleByDefault: false,
              getValue: (t) => t.project_id ?? null,
              defaultValue: null,
              filterOptions: projectFilterOptions,
              groupable: true,
              sortable: false,
              filterable: true,
              filterSearchable: true,
              renderPill: (item, onChange, collapsed) => (
                <TaskProjectEntityPill
                  project={item.project ?? null}
                  projects={projects.map((p) => ({ id: p.id, name: p.name }))}
                  collapsed={collapsed}
                  onChange={(nextProjectId) => {
                    if (isExistingTask(item))
                      handleProjectChange(item, nextProjectId);
                    onChange(nextProjectId);
                  }}
                />
              ),
            } as EntityListPillColumn<TaskWithAssignee, unknown>,
          ]
        : []),
      ...[
            {
              key: "due_date",
              label: "Due date",
              visibleByDefault: true,
              getValue: (t: TaskWithAssignee) => t.due_date ?? null,
              defaultValue: null,
              filterType: "date-range" as const,
              groupable: false,
              sortable: true,
              filterable: true,
              compare: (a: unknown, b: unknown) => {
                const da = a ? new Date(a as string).getTime() : 0;
                const db = b ? new Date(b as string).getTime() : 0;
                return da - db;
              },
              renderPill: (
                item: TaskWithAssignee,
                onChange: (value: unknown) => void,
                collapsed?: boolean,
              ) => (
                <TaskDueDateEntityPill
                  task={item}
                  collapsed={collapsed}
                  onChange={(dueDate) => {
                    if (isExistingTask(item))
                      handleDueDateChange(item, dueDate);
                    onChange(dueDate);
                  }}
                />
              ),
            } as EntityListPillColumn<TaskWithAssignee, unknown>,
            {
              key: "estimate",
              label: "Estimate",
              visibleByDefault: true,
              getValue: (t: TaskWithAssignee) => t.estimate ?? null,
              defaultValue: null,
              filterOptions: ESTIMATE_OPTIONS.map((o) => ({
                value: o.value as unknown,
                label: o.label,
              })),
              groupable: true,
              sortable: true,
              filterable: true,
              compare: (a: unknown, b: unknown) =>
                (Number(a) ?? 0) - (Number(b) ?? 0),
              renderPill: (
                item: TaskWithAssignee,
                onChange: (value: unknown) => void,
                collapsed?: boolean,
              ) => (
                <TaskEstimateEntityPill
                  value={item.estimate ?? null}
                  collapsed={collapsed}
                  onChange={(v) => {
                    if (isExistingTask(item)) handleEstimateChange(item, v);
                    onChange(v);
                  }}
                />
              ),
            } as EntityListPillColumn<TaskWithAssignee, unknown>,
          ],
      {
        key: "priority",
        label: "Priority",
        visibleByDefault: true,
        getValue: (t) => t.priority ?? 0,
        defaultValue: 0,
        filterOptions: PRIORITY_OPTIONS.map((o) => ({
          value: o.value as unknown,
          label: o.label,
        })),
        groupable: true,
        sortable: true,
        filterable: true,
        alwaysAtBottom: [0],
        compare: (a, b) => {
          const pa = Number(a) || 0;
          const pb = Number(b) || 0;
          if (pa === pb) return 0;
          if (pa === 0) return 1;
          if (pb === 0) return -1;
          return pa - pb;
        },
        renderPill: (item, onChange, collapsed) => (
          <TaskPriorityEntityPill
            value={(item.priority ?? 0) as TaskPriority}
            collapsed={collapsed}
            onChange={(v) => {
              if (isExistingTask(item)) handlePriorityChange(item, v);
              onChange(v);
            }}
          />
        ),
      },
    ],
    [
      defaultAssignee,
      assigneeFilterOptions,
      issueFilterOptions,
      projectFilterOptions,
      staffList,
      issues,
      projects,
      showAssigneePill,
      showIssuePill,
      showProjectPill,
      showLinkPill,
      isLinkedTaskList,
      handleAssigneeChange,
      handleIssueChange,
      handleProjectChange,
      handleDueDateChange,
      handleEstimateChange,
      handlePriorityChange,
      updateTask,
    ],
  );

  const groupByOptions = [
    { key: "assignee", label: "Assignee" },
    { key: "due_date", label: "Due date" },
    { key: "estimate", label: "Estimate" },
    { key: "status", label: "Status" },
    { key: "priority", label: "Priority" },
    { key: "project_id", label: "Project" },
  ];

  const sortByOptions = [
    { key: "due_date", label: "Due date" },
    { key: "estimate", label: "Estimate" },
    { key: "priority", label: "Priority" },
    { key: "status", label: "Status" },
  ];

  const getGroupOrder = useCallback(
    (columnKey: string, valueKey: string): number => {
      if (columnKey === "status") {
        const statusOrder: Record<string, number> = {
          backlog: 0,
          todo: 1,
          in_progress: 2,
          in_review: 3,
          done: 4,
          __null__: 999,
        };
        return statusOrder[valueKey] ?? 999;
      }
      if (columnKey === "due_date") {
        if (valueKey === "__null__") return 99999999999999;
        const t = new Date(valueKey).getTime();
        return isNaN(t) ? 0 : t;
      }
      return 0;
    },
    [],
  );

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [createDefaultStatus, setCreateDefaultStatus] =
    useState<TaskStatus>("todo");
  const [createDefaultValues, setCreateDefaultValues] = useState<
    Partial<TaskFormData>
  >({});
  const handleBoardUpdate = useCallback(
    (task: TaskWithAssignee, updates: Partial<TaskWithAssignee>) => {
      const finalUpdates = { ...updates } as TaskUpdate;
      if (updates.status === "done") {
        finalUpdates.completed_by = currentStaff?.id ?? null;
      }
      updateTask.mutate({ id: task.id, updates: finalUpdates });
    },
    [updateTask, currentStaff?.id],
  );
  const columnDefs: KanbanColumnDef<TaskWithAssignee, unknown>[] = useMemo(
    () => [
      {
        key: "status",
        label: "Status",
        getValue: (t) => t.status,
        options: TASK_STATUS_OPTIONS.map((o) => ({
          value: o.value,
          label: o.label,
        })),
        onValueChange: (t, v) =>
          handleBoardUpdate(t, { status: v as TaskStatus }),
      },
      {
        key: "priority",
        label: "Priority",
        getValue: (t) => t.priority ?? 0,
        options: PRIORITY_OPTIONS,
        onValueChange: (t, v) =>
          handleBoardUpdate(t, { priority: v as number }),
      },
      {
        key: "assignee",
        label: "Assignee",
        getValue: (t) => t.assigned_to ?? "__null__",
        options: [
          { value: "__null__", label: "Unassigned" },
          ...staffList.map((s) => ({
            value: s.id,
            label: `${s.first_name} ${s.last_name}`,
          })),
        ],
        onValueChange: (t, v) =>
          handleBoardUpdate(t, {
            assigned_to: v === "__null__" ? null : (v as string),
          }),
      },
    ],
    [handleBoardUpdate, staffList],
  );

  const activeColumnKey =
    groupBy && columnDefs.some((column) => column.key === groupBy)
      ? groupBy
      : "status";
  const handleBoardAdd = useCallback(
    (columnValue: unknown) => {
      const defaults: Partial<TaskFormData> = { status: "todo" as TaskStatus };
      if (activeColumnKey === "status") {
        defaults.status = columnValue as TaskStatus;
      } else if (activeColumnKey === "priority") {
        defaults.priority = columnValue as number;
      } else if (activeColumnKey === "assignee") {
        defaults.assignedTo =
          columnValue === "__null__" ? null : (columnValue as string);
      }

      if (issueId) defaults.issueId = issueId;
      if (projectId) defaults.projectId = projectId;

      setCreateDefaultStatus(defaults.status ?? "todo");
      setCreateDefaultValues(defaults);
      setIsCreateDialogOpen(true);
    },
    [activeColumnKey, issueId, projectId],
  );

  function openTask(id: string) {
    setSelectedTaskId(id);
    setIsEditDialogOpen(true);
  }

  return (
    <>
      <EntityCollection<TaskWithAssignee>
        keyboardActions={[
          { key: "d", kind: "date", label: "Due date", options: [], apply: (item,value) => updateTask.mutateAsync({id:item.id, updates:{due_date:value === null ? null : String(value)}}) },
          { key: "e", label: "Estimate", options: [{id:'none',value:null,label:'None'}, ...ESTIMATE_OPTIONS], apply: (item,value) => updateTask.mutateAsync({id:item.id, updates:{estimate:value === null ? null : Number(value)}}) },
          { key: "s", label: "Change status", options: TASK_STATUS_OPTIONS, apply: (item, value) => updateTask.mutateAsync({ id: item.id, updates: { status: value as TaskStatus } }) },
          { key: "p", label: "Change priority", options: PRIORITY_OPTIONS, apply: (item, value) => updateTask.mutateAsync({ id: item.id, updates: { priority: Number(value)  } }) },
          { key: "a", label: "Assign", options: [{ value: null, label: "Unassigned" }, ...staffList.map(staff => ({value: staff.id, label: [staff.first_name, staff.last_name].filter(Boolean).join(" ")}))], apply: (item,value) => updateTask.mutateAsync({id: item.id, updates: { assigned_to: value === null ? null : String(value) } }) },
        ]}
        viewTarget="tasks"
        committedViewHref={committedViewHref}
        defaultViewSettings={{ ...defaultViewSettings, layout: "board" }}
        seedScope={isLinkedTaskList ? "linked" : undefined}
        includeSavedView={isLinkedTaskList ? includeLinkedView : undefined}
        layout={layout}
        board={{
          columnDefs,
          renderCard: (item, keys) => (
            <TaskCard
              task={item}
              rightPills={rightPills}
              visiblePillKeys={keys}
              onOpen={openTask}
            />
          ),
          onAdd: handleBoardAdd,
        }}
        items={filteredTasks}
        getItemId={(t) => t.id}
        renderName={(t) => t.title ?? ""}
        statusColumn={
          statusColumn as EntityListStatusColumn<TaskWithAssignee, unknown>
        }
        rightPills={rightPills}
        visiblePillKeys={visiblePillKeys}
        onVisiblePillKeysChange={setVisiblePillKeys}
        groupByOptions={hideToolbar ? [] : groupByOptions}
        sortByOptions={sortByOptions}
        groupBy={embedLocked ? (embedView?.groupBy ?? null) : groupBy}
        onGroupByChange={embedLocked ? undefined : setGroupBy}
        sortBy={embedLocked ? (embedView?.sortBy ?? "name") : sortBy}
        sortDirection={
          embedLocked ? (embedView?.sortDirection ?? "asc") : sortDirection
        }
        onSortChange={embedLocked ? undefined : handleSortChange}
        onAdd={showInlineAddRow ? handleAdd : undefined}
        onRowClick={(item) => openTask(item.id)}
        inlineAdd
        addButtonLabel="Add task"
        addButtonVariant="default"
        addButtonShowLabel={true}
        emptyMessage={isLinkedTaskList ? "" : "No tasks match your filters"}
        isLoading={isLoading}
        filters={filters}
        onFiltersChange={hideToolbar ? undefined : setFilters}
        searchValue={search}
        onSearchChange={hideToolbar ? undefined : setSearch}
        searchPlaceholder="Search tasks..."
        quickFilters={hideToolbar ? [] : quickFilters}
        onApplyQuickFilter={hideToolbar ? undefined : handleApplyQuickFilter}
        getGroupOrder={getGroupOrder}
        getGroupLabel={(columnKey, valueKey) => {
          if (columnKey === "assignee") {
            if (valueKey === "__null__") return "Unassigned";
            const s = staffList.find((x) => x.id === valueKey);
            return s
              ? `${s.first_name ?? ""} ${s.last_name ?? ""}`.trim() || valueKey
              : valueKey;
          }
          if (columnKey === "estimate") {
            if (valueKey === "__null__") return "No estimate";
            const label = getEstimateLabel(Number(valueKey));
            return label ?? valueKey;
          }
          if (columnKey === "due_date") {
            if (valueKey === "__null__") return "No due date";
            return formatShortDate(valueKey);
          }
          if (columnKey === "status") {
            if (valueKey === "__null__") return "No status";
            return getStatusLabel(valueKey as TaskStatus);
          }
          if (columnKey === "priority") {
            if (valueKey === "__null__") return "No priority";
            return getPriorityLabel(Number(valueKey) as TaskPriority);
          }
          if (columnKey === "issue_id") {
            if (valueKey === "__null__") return "No issue";
            const issue = issues.find((i) => i.id === valueKey);
            return issue?.name || valueKey;
          }
          if (columnKey === "project_id") {
            if (valueKey === "__null__") return "No project";
            const project = projects.find((p) => p.id === valueKey);
            return project?.name || valueKey;
          }
          return valueKey === "__null__" ? "No value" : valueKey;
        }}
        descriptionConfig={
          hideToolbar
            ? undefined
            : {
                enabled: true,
                renderEditor: ({ value, onChange, placeholder, ref }) => (
                  <AdminRichTextEditorWithImages
                    ref={
                      ref as React.RefObject<
                        import("@altitutor/ui").RichTextEditorRef
                      >
                    }
                    content={value}
                    onChange={onChange}
                    placeholder={placeholder}
                    className="min-h-[60px]"
                    context="tasks"
                    mentionSuggestions={mentionSuggestions}
                  />
                ),
                placeholder: "Add task description...",
              }
        }
        renderAddRow={
          issueId || projectId
            ? (props) => (
                <TaskListAddRowWithSearch
                  addRowProps={props}
                  issueId={issueId}
                  projectId={projectId}
                  linkedTaskIds={filteredTasks.map((t) => t.id)}
                  onLinkTask={handleLinkTaskFromSearch}
                />
              )
            : undefined
        }
        hideToolbar={hideToolbar}
        noPadding={noPadding}
        compact={compact}
      />

      {selectedTaskId && (
        <EditTaskDialog
          isOpen={isEditDialogOpen}
          onClose={() => {
            setIsEditDialogOpen(false);
            setSelectedTaskId(null);
          }}
          taskId={selectedTaskId}
        />
      )}
      <CreateTaskDialog
        isOpen={isCreateDialogOpen}
        onClose={() => setIsCreateDialogOpen(false)}
        defaultStatus={createDefaultStatus}
        defaultValues={createDefaultValues}
        issue={issueId ? issues.find((i) => i.id === issueId) || null : null}
        project={
          projectId ? projects.find((p) => p.id === projectId) || null : null
        }
      />
    </>
  );
}

'use client';

import { useState } from 'react';
import { Button, SearchableSelect } from '@altitutor/ui';
import { ArrowRight, User, Gauge, Link2, FolderKanban } from 'lucide-react';
import { cn } from '@/shared/utils';
import { useEntityNavigation } from '@/shared/contexts/EntityNavigation';
import {
  getEstimateLabel,
  getUserInitials,
  ESTIMATE_OPTIONS,
} from '../../utils/taskUtils';
import type { TaskWithAssignee } from '../../types';

const pillTriggerClass =
  'inline-flex h-8 items-center gap-1.5 rounded-full border bg-background group transition-colors hover:bg-brand-lightBlue/10 dark:hover:bg-brand-dark-card/70 dark:hover:text-white';
const emptyPillContentClass = 'text-muted-foreground opacity-40 group-hover:opacity-100';

type AssigneeLike = { id: string; first_name: string | null; last_name: string | null };

type StaffLike = { id: string; first_name: string | null; last_name: string | null };

export function TaskAssigneeEntityPill({
  task,
  staffList,
  onChange,
  collapsed,
}: {
  task: TaskWithAssignee;
  staffList: StaffLike[];
  onChange: (staffId: string | null) => void;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const assignee: AssigneeLike | null = (() => {
    const a = task.assignee;
    if (a && typeof a === 'object' && 'first_name' in a) return a as AssigneeLike;
    const id = (typeof a === 'string' ? a : (task as { assigned_to?: string | null }).assigned_to) ?? null;
    if (!id) return null;
    const staff = staffList.find((s) => s.id === id);
    return staff ? { id: staff.id, first_name: staff.first_name, last_name: staff.last_name } : null;
  })();
  const initials = assignee ? getUserInitials(assignee.first_name, assignee.last_name) : null;

  return (
    <SearchableSelect<StaffLike>
      items={staffList}
      value={assignee}
      onValueChange={(s) => onChange(s?.id ?? null)}
      getItemId={(s) => s.id}
      getItemLabel={(s) => `${s.first_name ?? ''} ${s.last_name ?? ''}`.trim() || 'Unnamed'}
      placeholder="Assign"
      searchPlaceholder="Search staff..."
      emptyMessage="No staff found"
      trigger={
        <button
          data-button-variant="outline"
          type="button"
          className={cn(
            pillTriggerClass,
            collapsed ? 'px-2 w-auto' : 'px-3 text-xs'
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {assignee ? (
            <>
              <div className="w-4 h-4 rounded-full bg-muted flex items-center justify-center text-muted-foreground text-[10px] font-medium flex-shrink-0">
                {initials}
              </div>
              {!collapsed && (
                <span className="truncate max-w-[80px]">
                  {assignee.first_name} {assignee.last_name}
                </span>
              )}
            </>
          ) : (
            <>
              <User className={cn("h-3 w-3", emptyPillContentClass)} />
              {!collapsed && (
                <span className={emptyPillContentClass}>Assign</span>
              )}
            </>
          )}
        </button>
      }
      allowClear
      clearLabel="Unassigned"
      contentWidth="280px"
      align="start"
      open={open}
      onOpenChange={setOpen}
      renderItem={(s, isSelected) => (
        <>
          <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-xs flex-shrink-0">
            {getUserInitials(s.first_name, s.last_name)}
          </div>
          <span className={cn("truncate", isSelected && "font-medium")}>
            {`${s.first_name ?? ''} ${s.last_name ?? ''}`.trim() || 'Unnamed'}
          </span>
        </>
      )}
    />
  );
}

export { PriorityEntityPill as TaskPriorityEntityPill } from '@/shared/components/PriorityEntityPill';

const NONE_ESTIMATE = { value: null, label: 'None' } as const;
type EstimateOption = { value: number | null; label: string };
const ESTIMATE_ITEMS: EstimateOption[] = [
  NONE_ESTIMATE,
  ...ESTIMATE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
];

export function TaskEstimateEntityPill({
  value,
  onChange,
  collapsed,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  collapsed?: boolean;
}) {
  const label = value ? getEstimateLabel(value) : null;
  const isEmpty = value == null;
  const selectedItem = value == null ? NONE_ESTIMATE : ESTIMATE_ITEMS.find((o) => o.value === value) ?? NONE_ESTIMATE;

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <SearchableSelect<EstimateOption>
        items={ESTIMATE_ITEMS}
        value={selectedItem}
        onValueChange={(item) => onChange(item?.value ?? null)}
        getItemLabel={(o) => o.label}
        getItemId={(o) => (o.value == null ? 'none' : String(o.value))}
        trigger={
          <button
          data-button-variant="outline"
            type="button"
            className={cn(
              pillTriggerClass,
              collapsed ? "px-2 w-auto" : "px-3 text-xs w-auto",
            )}
          >
            <Gauge className={cn("h-3 w-3 flex-shrink-0", isEmpty ? emptyPillContentClass : "text-foreground")} />
            {!collapsed && (
              <span className={cn("truncate", isEmpty && emptyPillContentClass)}>{label || 'Estimate'}</span>
            )}
          </button>
        }
      />
    </div>
  );
}

type IssueLike = { id: string; name: string | null };

export function TaskIssueEntityPill({
  issue,
  issues,
  onChange,
  collapsed,
}: {
  issue?: IssueLike | null;
  issues: IssueLike[];
  onChange: (issueId: string | null) => void;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <SearchableSelect<IssueLike>
      items={issues}
      value={issue ?? null}
      onValueChange={(i) => onChange(i?.id ?? null)}
      getItemId={(i) => i.id}
      getItemLabel={(i) => i.name || 'Untitled issue'}
      placeholder="Issue"
      searchPlaceholder="Search issues..."
      emptyMessage="No issues found"
      trigger={
        <button
          data-button-variant="outline"
          type="button"
          className={cn(
            pillTriggerClass,
            collapsed ? 'px-2 w-auto' : 'px-3 text-xs'
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <Link2 className={cn("h-3 w-3 flex-shrink-0", issue ? "text-foreground" : emptyPillContentClass)} />
          {!collapsed && (
            <span className={cn("truncate max-w-[120px]", !issue && emptyPillContentClass)}>
              {issue?.name || 'Issue'}
            </span>
          )}
        </button>
      }
      allowClear
      clearLabel="No issue"
      contentWidth="320px"
      align="start"
      open={open}
      onOpenChange={setOpen}
    />
  );
}

type ProjectLike = { id: string; name: string | null };

export function TaskProjectEntityPill({
  project,
  projects,
  onChange,
  collapsed,
}: {
  project?: ProjectLike | null;
  projects: ProjectLike[];
  onChange: (projectId: string | null) => void;
  collapsed?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <SearchableSelect<ProjectLike>
      items={projects}
      value={project ?? null}
      onValueChange={(p) => onChange(p?.id ?? null)}
      getItemId={(p) => p.id}
      getItemLabel={(p) => p.name || 'Untitled project'}
      placeholder="Project"
      searchPlaceholder="Search projects..."
      emptyMessage="No projects found"
      trigger={
        <button
          data-button-variant="outline"
          type="button"
          className={cn(
            pillTriggerClass,
            collapsed ? 'px-2 w-auto' : 'px-3 text-xs'
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <FolderKanban className={cn('h-3 w-3 flex-shrink-0', project ? 'text-foreground' : emptyPillContentClass)} />
          {!collapsed && (
            <span className={cn('truncate max-w-[120px]', !project && emptyPillContentClass)}>
              {project?.name || 'Project'}
            </span>
          )}
        </button>
      }
      allowClear
      clearLabel="No project"
      contentWidth="320px"
      align="start"
      open={open}
      onOpenChange={setOpen}
    />
  );
}

type TaskLink = (IssueLike | ProjectLike) & { type: 'issue' | 'project' };

export function TaskLinkEntityPill({
  issue,
  project,
  issues,
  projects,
  onChange,
  collapsed,
}: {
  issue?: IssueLike | null;
  project?: ProjectLike | null;
  issues: IssueLike[];
  projects: ProjectLike[];
  onChange: (link: TaskLink | null) => void;
  collapsed?: boolean;
}) {
  const { openIssue, openProject } = useEntityNavigation();
  const [open, setOpen] = useState(false);
  const activeLink: TaskLink | null = project
    ? { ...project, type: 'project' }
    : issue ? { ...issue, type: 'issue' } : null;
  const label = activeLink ? activeLink.name || `Untitled ${activeLink.type}` : 'Link issue or project';
  const Icon = activeLink?.type === 'project' ? FolderKanban : Link2;
  return (
    <div className="flex min-w-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
      <SearchableSelect<TaskLink>
        items={[]}
        open={open}
        onOpenChange={setOpen}
        groups={open ? [
          { label: 'Issues', items: issues.map((item) => ({ ...item, type: 'issue' })) },
          { label: 'Projects', items: projects.map((item) => ({ ...item, type: 'project' })) },
        ] : []}
        value={activeLink}
        onValueChange={onChange}
        getItemId={(item) => `${item.type}:${item.id}`}
        getItemLabel={(item) => item.name || `Untitled ${item.type}`}
        allowClear
        clearLabel="No link"
        searchPlaceholder="Search issues and projects"
        trigger={
          <button
            data-button-variant="outline"
            type="button"
            className={cn(pillTriggerClass, collapsed ? 'px-2' : 'min-w-0 px-3 text-xs')}
            title={label}
            aria-label={label}
          >
            <Icon className={cn('size-3 shrink-0', !activeLink && emptyPillContentClass)} />
            {!collapsed && <span className="max-w-[150px] truncate">{label}</span>}
          </button>
        }
      />
      {activeLink && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 rounded-full"
          aria-label={`Go to ${activeLink.type} ${label}`}
          onClick={() => (activeLink.type === 'project' ? openProject : openIssue)(activeLink.id)}
        >
          <ArrowRight className="size-3.5" />
        </Button>
      )}
    </div>
  );
}

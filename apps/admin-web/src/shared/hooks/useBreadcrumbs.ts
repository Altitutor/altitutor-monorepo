'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { primaryTrail } from '@/shared/utils/primaryOwnership';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PanePageTitle } from "./usePanePageHeader";
import type { BreadcrumbItem } from '@/shared/components/Breadcrumb';
import { studentsApi } from '@/features/students/api';
import { staffApi } from '@/features/staff/api';
import { classesApi } from '@/features/classes/api';
import { sessionsApi } from '@/features/sessions/api';
import { subjectsApi } from '@/features/subjects/api';
import { topicsApi } from '@/features/topics/api';
import { tasksApi } from '@/features/tasks/api';
import { issuesApi } from '@/features/issues/api/issues';
import { projectsApi } from '@/features/projects/api/projects';
import { adminInterviewObserverKey, fetchAdminInterviewObserver } from '@/features/interviews/api/round';
import { useNote } from '@/features/notes/api/queries';
import { foldersApi } from '@/features/notes/api/folders';
import { foldersKeys } from '@/features/notes/api/queryKeys';
import { fetchWorkspaceFile, workspaceFileKey } from '@/features/files-workspace/api/files';
import { workspaceFolderHref } from '@/features/files-workspace/constants';

// Map of path segments to display labels
const pathLabelMap: Record<string, string> = {
  dashboard: 'Home',
  agent: 'Agent',
  archive: 'Archived chats',
  'ai-models': 'Model providers',
  'ai-connections': 'MCP connections',
  tasks: 'Tasks',
  issues: 'Issues',
  projects: 'Projects',
  students: 'Students',
  staff: 'Staff',
  classes: 'Classes',
  sessions: 'Sessions',
  messages: 'Messages',
  email: 'Email',
  'deleted-records': 'Deleted entities',
  feedback: 'Feedback',
  forms: 'Forms',
  invoices: 'Invoices',
  reports: 'Reports',
  subjects: 'Subjects',
  topics: 'Topics',
  'trial-students': 'Trial students',
  ucat: 'UCAT',
  notes: 'Notes',
  documents: 'Documents',
  files: 'Files',
  settings: 'Settings',
  billing: 'Billing',
  'to-invoice': 'To invoice',
  adjustments: 'Adjustments',
  payments: 'Payments',
  pricing: 'Pricing',
  reconciliation: 'Reconciliation',
  'subject-overrides': 'Subject Overrides',
  bulk: 'Bulk',
  templates: 'Templates',
  blockouts: 'Blockouts',
  booking: 'Booking',
  'my-account': 'My Account',
};

/**
 * Capitalizes the first letter of a string
 */
function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Converts a path segment to a display label
 */
function getLabelForSegment(segment: string): string {
  // Check if we have a specific label mapping
  if (pathLabelMap[segment]) {
    return pathLabelMap[segment];
  }

  // Convert kebab-case to Title Case
  return segment
    .split('-')
    .map(word => capitalize(word))
    .join(' ');
}

/**
 * Check if a segment is a UUID
 */
function isUUID(segment: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment);
}

/**
 * Hook to generate breadcrumbs from the current pathname
 */
export function useBreadcrumbs(editorFolderId: string | null = null): BreadcrumbItem[] {
  const pathname = usePathname();

  const searchParams = useSearchParams();
  const trail = useMemo(()=>primaryTrail(pathname,new URLSearchParams(searchParams.toString())),[pathname,searchParams]);
  const breadcrumbPath = trail.length ? [...trail,pathname].join('') : pathname;
  // Parse path segments
  const segments = useMemo(() => {
    return breadcrumbPath.split('/').filter(Boolean);
  }, [breadcrumbPath]);

  const workspaceFolderId = pathname.match(/^\/files\/folders\/([^/]+)\/?$/)?.[1];
  const workspaceFileId = pathname.match(/^\/files\/items\/([^/]+)\/?$/)?.[1];
  const workspaceEditorKind = pathname.match(/^\/files\/(databases|workbooks|forms)\/[^/]+(?:\/responses)?\/?$/)?.[1];
  const workspaceFile = useQuery({
    queryKey: workspaceFileKey(workspaceFileId ?? ''),
    queryFn: ({ signal }) => fetchWorkspaceFile(workspaceFileId ?? '', signal),
    enabled: !!workspaceFileId,
    staleTime: 60_000,
  });
  const workspaceFolders = useQuery({
    queryKey: foldersKeys.list(),
    queryFn: foldersApi.list,
    enabled: !!workspaceFolderId || !!workspaceFile.data?.file.folder_id || (!!workspaceEditorKind && !!editorFolderId),
    staleTime: 60_000,
  });

  const interviewRoundId = pathname.match(/^\/interviews\/rounds\/([^/]+)\/?$/)?.[1];
  const interviewRoundQuery = useQuery({
    queryKey: adminInterviewObserverKey(interviewRoundId, null),
    queryFn: ({ signal }) => fetchAdminInterviewObserver(interviewRoundId!, null, undefined, signal),
    enabled: !!interviewRoundId,
    staleTime: 30_000,
  });

  // Determine which entity IDs we need to fetch
  const entityIds = useMemo(() => {
    const ids: {
      type: 'student' | 'staff' | 'class' | 'session' | 'subject' | 'topic' | 'note' | 'task' | 'issue' | 'project';
      id: string;
      index: number;
    }[] = [];

    segments.forEach((segment, index) => {
      if (isUUID(segment)) {
        // Determine entity type based on previous segment
        const prevSegment = index > 0 ? segments[index - 1] : '';

        if (prevSegment === 'students') {
          ids.push({ type: 'student', id: segment, index });
        } else if (prevSegment === 'staff') {
          ids.push({ type: 'staff', id: segment, index });
        } else if (prevSegment === 'classes') {
          ids.push({ type: 'class', id: segment, index });
        } else if (prevSegment === 'sessions') {
          ids.push({ type: 'session', id: segment, index });
        } else if (prevSegment === 'subjects') {
          // Could be subject or topic (if next segment is 'topics')
          const nextSegment = index < segments.length - 1 ? segments[index + 1] : '';
          if (nextSegment === 'topics') {
            // This is a subject ID, topic comes after
            ids.push({ type: 'subject', id: segment, index });
          } else {
            ids.push({ type: 'subject', id: segment, index });
          }
        } else if (prevSegment === 'topics' || (index > 1 && segments[index - 2] === 'subjects' && segments[index - 1] === 'topics')) {
          ids.push({ type: 'topic', id: segment, index });
        } else if (prevSegment === 'documents') {
          ids.push({ type: 'note', id: segment, index });
        } else if (prevSegment === 'tasks') {
          ids.push({ type: 'task', id: segment, index });
        } else if (prevSegment === 'issues') {
          ids.push({ type: 'issue', id: segment, index });
        } else if (prevSegment === 'projects') {
          ids.push({ type: 'project', id: segment, index });
        } else if (prevSegment === 'invoices') {
          // Invoices keep ID as-is
        }
      }
    });

    return ids;
  }, [segments]);

  const topicId = [...entityIds].reverse().find(entity => entity.type === 'topic')?.id;
  const topicBreadcrumbs = useQuery({
    queryKey: ['topic-breadcrumbs', topicId],
    enabled: !!topicId,
    staleTime: 1000 * 60 * 5,
    queryFn: async (): Promise<BreadcrumbItem[]> => {
      const topic = await topicsApi.getTopic(topicId!);
      if (!topic) return [];
      const [subject, topics] = await Promise.all([
        subjectsApi.getSubject(topic.subject_id),
        topicsApi.getTopicsBySubject(topic.subject_id),
      ]);
      const byId = new Map([...topics, topic].map(item => [item.id, item]));
      const ancestors = [];
      const visited = new Set<string>();
      let current: typeof topic | undefined = topic;
      while (current && current.subject_id === topic.subject_id && !visited.has(current.id)) {
        visited.add(current.id);
        ancestors.unshift(current);
        current = current.parent_id ? byId.get(current.parent_id) : undefined;
      }
      return [
        {label: 'Subjects', href: '/subjects'},
        {label: subject?.short_name ?? subject?.long_name ?? subject?.name ?? 'Subject', href: `/subjects/${topic.subject_id}`},
        ...ancestors.map(item => ({
          label: [item.code, item.name].filter(Boolean).join(' '),
          href: `/subjects/${topic.subject_id}/topics/${item.id}`,
        })),
      ];
    },
  });

  // Fetch entity names
  const studentQueries = useQuery({
    queryKey: ['breadcrumb-student', entityIds.filter(e => e.type === 'student').map(e => e.id)],
    queryFn: async () => {
      const studentIds = entityIds.filter(e => e.type === 'student').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        studentIds.map(async (id) => {
          try {
            const student = await studentsApi.getStudent(id);
            if (student) {
              results[id] = `${student.first_name} ${student.last_name}`;
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'student'),
    staleTime: 1000 * 60 * 5,
  });

  const staffQueries = useQuery({
    queryKey: ['breadcrumb-staff', entityIds.filter(e => e.type === 'staff').map(e => e.id)],
    queryFn: async () => {
      const staffIds = entityIds.filter(e => e.type === 'staff').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        staffIds.map(async (id) => {
          try {
            const staff = await staffApi.getStaff(id);
            if (staff) {
              results[id] = `${staff.first_name} ${staff.last_name}`;
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'staff'),
    staleTime: 1000 * 60 * 5,
  });

  const classQueries = useQuery({
    queryKey: ['breadcrumb-class', entityIds.filter(e => e.type === 'class').map(e => e.id)],
    queryFn: async () => {
      const classIds = entityIds.filter(e => e.type === 'class').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        classIds.map(async (id) => {
          try {
            const classData = await classesApi.getClassWithDetails(id);
            if (classData.class) {
              const subjectName =
                classData.subject?.short_name ??
                classData.subject?.long_name ??
                classData.subject?.name ??
                '';

              results[id] =
                classData.class.short_name?.trim() ??
                subjectName;
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'class'),
    staleTime: 1000 * 60 * 5,
  });

  const sessionQueries = useQuery({
    queryKey: ['breadcrumb-session', entityIds.filter(e => e.type === 'session').map(e => e.id)],
    queryFn: async () => {
      const sessionIds = entityIds.filter(e => e.type === 'session').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        sessionIds.map(async (id) => {
          try {
            const sessionData = await sessionsApi.getSessionWithTutorLog(id);
            const session = sessionData.session;
            if (session?.short_name?.trim()) {
              results[id] = session.short_name.trim();
              return;
            }
            if (session?.class) {
              const classData = await classesApi.getClassWithDetails(session.class.id);
              if (classData.class) {
                results[id] = classData.class.short_name?.trim() ?? '';
              }
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'session'),
    staleTime: 1000 * 60 * 5,
  });

  const subjectQueries = useQuery({
    queryKey: ['breadcrumb-subject', entityIds.filter(e => e.type === 'subject').map(e => e.id)],
    queryFn: async () => {
      const subjectIds = entityIds.filter(e => e.type === 'subject').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        subjectIds.map(async (id) => {
          try {
            const subject = await subjectsApi.getSubject(id);
            if (subject) {
              results[id] = subject.short_name ?? subject.long_name ?? subject.name ?? '';
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: !topicId && entityIds.some(e => e.type === 'subject'),
    staleTime: 1000 * 60 * 5,
  });

  const taskQueries = useQuery({
    queryKey: ['breadcrumb-task', entityIds.filter(e => e.type === 'task').map(e => e.id)],
    queryFn: async () => {
      const taskIds = entityIds.filter(e => e.type === 'task').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        taskIds.map(async (id) => {
          try {
            const task = await tasksApi.get(id);
            if (task?.title) {
              results[id] = task.title;
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'task'),
    staleTime: 1000 * 60 * 5,
  });

  const issueQueries = useQuery({
    queryKey: ['breadcrumb-issue', entityIds.filter(e => e.type === 'issue').map(e => e.id)],
    queryFn: async () => {
      const issueIds = entityIds.filter(e => e.type === 'issue').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        issueIds.map(async (id) => {
          try {
            const issue = await issuesApi.get(id);
            if (issue?.name) {
              results[id] = issue.name;
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'issue'),
    staleTime: 1000 * 60 * 5,
  });

  const projectQueries = useQuery({
    queryKey: ['breadcrumb-project', entityIds.filter(e => e.type === 'project').map(e => e.id)],
    queryFn: async () => {
      const projectIds = entityIds.filter(e => e.type === 'project').map(e => e.id);
      const results: Record<string, string> = {};
      await Promise.all(
        projectIds.map(async (id) => {
          try {
            const project = await projectsApi.get(id);
            if (project?.name) {
              results[id] = project.name;
            }
          } catch {
            // Ignore errors
          }
        })
      );
      return results;
    },
    enabled: entityIds.some(e => e.type === 'project'),
    staleTime: 1000 * 60 * 5,
  });

  // Get note ID if we're on a note page
  const noteId = useMemo(() => {
    const noteEntity = entityIds.find(e => e.type === 'note');
    return noteEntity?.id;
  }, [entityIds]);

  const noteQuery = useNote(noteId || '', !!noteId);

  return useMemo(() => {
    if (workspaceFolderId || workspaceFileId || workspaceEditorKind) {
      const folderById = new Map((workspaceFolders.data ?? []).map((folder) => [folder.id, folder]));
      const visited = new Set<string>();
      const parents: BreadcrumbItem[] = [];
      let id = workspaceFolderId ?? workspaceFile.data?.file.folder_id ?? editorFolderId;
      while (id && !visited.has(id)) {
        visited.add(id);
        const folder = folderById.get(id);
        if (!folder) break;
        parents.unshift({ label: folder.name, href: workspaceFolderHref(folder.id) });
        id = folder.parent_id;
      }
      if (workspaceFileId) parents.push({ label: workspaceFile.data?.file.filename || 'File' });
      else if (workspaceEditorKind) parents.push({ label: workspaceEditorKind === 'databases' ? 'Database' : workspaceEditorKind === 'workbooks' ? 'Spreadsheet' : 'Form' });
      else if (!parents.length) parents.push({ label: 'Folder' });
      return [{ label: 'Files', href: '/files' }, ...parents];
    }
    if (interviewRoundId) return [{label:'Sessions',href:'/sessions'},{label:interviewRoundQuery.data?.round.name ?? 'Interview'}];
    if (topicId) return topicBreadcrumbs.data?.length ? topicBreadcrumbs.data : [{label: 'Subjects', href: '/subjects'}, {label: 'Loading topic…'}];
    // If we're on the dashboard, just return Dashboard
    if (segments.length === 0 || (segments.length === 1 && segments[0] === 'dashboard')) {
      return [{ label: 'Home', href: '/dashboard' }];
    }

    const items: BreadcrumbItem[] = [];

    // Build breadcrumb items from path segments
    let currentPath = '';
    segments.forEach((segment, index) => {
      currentPath += `/${segment}`;

      const isDynamicRoute = isUUID(segment);

      let label: string;
      if (isDynamicRoute) {
        // Try to get the entity name
        const entityId = entityIds.find(e => e.index === index);
        if (entityId) {
          let name: string | undefined;

          if (entityId.type === 'student') {
            name = studentQueries.data?.[entityId.id];
          } else if (entityId.type === 'staff') {
            name = staffQueries.data?.[entityId.id];
          } else if (entityId.type === 'class') {
            name = classQueries.data?.[entityId.id];
          } else if (entityId.type === 'session') {
            name = sessionQueries.data?.[entityId.id];
          } else if (entityId.type === 'subject') {
            name = subjectQueries.data?.[entityId.id];

          } else if (entityId.type === 'note') {
            name = noteQuery.data?.title;
          } else if (entityId.type === 'task') {
            name = taskQueries.data?.[entityId.id];
          } else if (entityId.type === 'issue') {
            name = issueQueries.data?.[entityId.id];
          } else if (entityId.type === 'project') {
            name = projectQueries.data?.[entityId.id];
          }

          if (name) {
            label = name;
          } else {
            // Show loading or fallback
            label = segment.substring(0, 8) + '...';
          }
        } else {
          // Invoice or other - keep ID truncated
          label = segment.substring(0, 8) + '...';
        }
      } else if (currentPath === '/trial-students/insights') {
        label = 'Conversion insights';
      } else {
        label = getLabelForSegment(segment);
      }

      const href =
        isDynamicRoute && entityIds.find(e => e.index === index)?.type === 'topic'
          ? currentPath
          : isDynamicRoute
            ? undefined
            : currentPath;

      if (trail.length && !isDynamicRoute && index > 0) return;
      const ancestorIndex = Math.floor(index / 2);
      const ancestorPath = trail[ancestorIndex];
      items.push({label,href: trail.length && ancestorPath && isDynamicRoute ? `${ancestorPath}${ancestorIndex ? `?trail=${encodeURIComponent(JSON.stringify(trail.slice(0,ancestorIndex)))}` : ''}` : href});
    });

    return items;
  }, [
    segments,
    workspaceFolderId, workspaceFileId, workspaceEditorKind, editorFolderId, workspaceFolders.data, workspaceFile.data,
    interviewRoundId,
    interviewRoundQuery.data?.round.name,
    topicId,
    topicBreadcrumbs.data,
    trail,
    entityIds,
    studentQueries.data,
    staffQueries.data,
    classQueries.data,
    sessionQueries.data,
    subjectQueries.data,
    noteQuery.data,
    taskQueries.data,
    issueQueries.data,
    projectQueries.data,
  ]);
}

/** Compose record and editor headers without exposing title precedence to callers. */
export function usePageBreadcrumbs({ label, editor }: {
  label?: string;
  editor?: PanePageTitle | null;
} = {}): { items: BreadcrumbItem[]; hasSection: boolean } {
  const pathname = usePathname();
  const currentEditor = editor?.pathname === pathname ? editor : null;
  const breadcrumbs = useBreadcrumbs(currentEditor?.folderId);
  const title = currentEditor?.title ?? label;
  const items = title
    ? breadcrumbs.map((item, index) =>
        index === breadcrumbs.length - 1 ? { ...item, label: title } : item,
      )
    : breadcrumbs;
  return {
    items: currentEditor?.section ? [...items, currentEditor.section] : items,
    hasSection: Boolean(currentEditor?.section),
  };
}

'use client';

import { useRouter } from 'next/navigation';
import { EntityChipIcon, NotificationRow } from '@altitutor/ui';
import { formatRelativeDate } from '@/features/messages/utils/templateHelpers';
import { useEntityNavigation } from '@/shared/contexts/EntityNavigation';
import type { Notification } from '../types';
import { formatSessionType } from '@/shared/utils';
import { openPayTierPortal } from '../utils/openPayTierPortal';

const sessionTypeToken = /\b(TRIAL_SESSION|HOMEWORK_HELP|EXAM_COURSE|SUBSIDY_INTERVIEW|STAFF_INTERVIEW|ADMIN_SHIFT|ADMIN_MEETING|CHECK_IN|TRIAL_SHIFT)\b/g;

function notificationText(value: string | null) {
  return value?.replace(sessionTypeToken, formatSessionType) ?? null;
}

const entityLinks: Record<string, { type: string; label: string }> = {
  tasks: { type: 'task', label: 'Task' },
  projects: { type: 'project', label: 'Project' },
  issues: { type: 'issue', label: 'Issue' },
  students: { type: 'student', label: 'Student' },
  parents: { type: 'parent', label: 'Parent' },
  staff: { type: 'staff', label: 'Staff' },
  classes: { type: 'class', label: 'Class' },
  sessions: { type: 'session', label: 'Session' },
  invoices: { type: 'invoice', label: 'Invoice' },
  documents: { type: 'document', label: 'Document' },
};

function NotificationEntityChip({ type, label }: { type: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border bg-muted px-1.5 text-xs font-medium text-foreground">
      <EntityChipIcon entityType={type} />
      {label}
    </span>
  );
}

function notificationBody(value: string | null, hasSession: boolean) {
  if (!hasSession || !value) return notificationText(value);
  return value.split(sessionTypeToken).map((part, index) => index % 2 ? (
    <NotificationEntityChip key={index} type="session" label={formatSessionType(part)} />
  ) : part);
}

interface NotificationItemProps {
  notification: Notification;
  onDismiss: () => void;
  onMarkRead?: () => void;
  onOpen: () => void;
}

export function NotificationItem({
  notification,
  onDismiss,
  onMarkRead,
  onOpen,
}: NotificationItemProps) {
  const router = useRouter();
  const entityModals = useEntityNavigation();
  const unread = !notification.read_at;
  const sessionModalMatch = notification.action_url?.match(/^modal:\/\/session\/([^/?#]+)$/);
  const route = notification.action_url?.match(/^\/(?:billing\/)?([a-z-]+)\/[^/?#]+/);
  const reference = sessionModalMatch ? entityLinks.sessions : route && entityLinks[route[1]];
  const hasSession = reference?.type === 'session';
  const bodyHasSessionChip = hasSession && (notification.body?.split(sessionTypeToken).length ?? 1) > 1;

  const handleClick = () => {
    onOpen();

    if (!notification.action_url) return;

    if (notification.notification_type === 'PAY_TIER_ELIGIBLE') {
      openPayTierPortal();
      return;
    }

    if (sessionModalMatch) {
      entityModals.openSession(decodeURIComponent(sessionModalMatch[1]));
      return;
    }

    if (notification.action_url.startsWith('http')) {
      window.open(notification.action_url, '_blank');
    } else {
      router.push(notification.action_url);
    }
  };

  return (
    <NotificationRow
      title={notificationText(notification.title)}
      body={notificationBody(notification.body, hasSession)}
      details={reference && !bodyHasSessionChip ? <span className="mt-1 block"><NotificationEntityChip {...reference} /></span> : undefined}
      timestamp={notification.created_at ? formatRelativeDate(notification.created_at) : 'unknown'}
      unread={unread}
      onOpen={handleClick}
      onDismiss={onDismiss}
      inlineActions={{ onMarkRead }}
    />
  );
}

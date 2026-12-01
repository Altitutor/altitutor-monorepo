import { studentNotificationAction } from '@altitutor/shared';

type NotificationDestination =
  | { name: 'calendar'; sessionId?: string; date?: string; cancelled?: true }
  | { name: 'billing' }
  | { name: 'profile' }
  | { name: 'resources' }
  | { name: 'flashcards' }
  | { name: 'interview'; path: string }
  | { name: 'inbox' };

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

function pathOf(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  return new URL(value, 'https://student.invalid');
}

export function notificationDestination(input: {
  actionUrl?: unknown;
  type?: unknown;
  metadata?: unknown;
  destination?: unknown;
  sessionId?: unknown;
  startAt?: unknown;
  cancelled?: unknown;
}): NotificationDestination | null {
  const path = pathOf(studentNotificationAction(input));
  const pathname = path?.pathname;
  if (path?.pathname.startsWith('/interviews/')) return { name: 'interview', path: path.pathname + path.search };
  if (pathname === '/settings/profile') return { name: 'profile' };
  if (pathname === '/billing' || pathname?.startsWith('/billing/') || input.destination === 'billing') return { name: 'billing' };
  if (pathname === '/resources' || pathname?.startsWith('/resources/')) return { name: 'resources' };
  if (pathname === '/flashcards' || pathname?.startsWith('/flashcards/')) return { name: 'flashcards' };

  const metadata = input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
    ? input.metadata as Record<string, unknown>
    : {};
  const sessionId = input.sessionId ?? metadata.sessionId ?? path?.searchParams.get('session') ?? path?.searchParams.get('sessionId');
  const startAt = input.startAt ?? metadata.startAt ?? path?.searchParams.get('date');
  if (pathname === '/classes' || input.destination === 'classes') {
    return {
      name: 'calendar',
      sessionId: typeof sessionId === 'string' && uuid.test(sessionId) ? sessionId : undefined,
      date: typeof startAt === 'string' && Number.isFinite(Date.parse(startAt)) ? startAt : undefined,
      ...(input.cancelled === true || metadata.cancelled === true ? { cancelled: true as const } : {}),
    };
  }
  return input.destination === 'inbox' ? { name: 'inbox' } : null;
}

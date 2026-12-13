import type { Database } from "../supabase/generated";

export type StudentNotificationRow = Pick<Database['public']['Views']['vstudent_notifications']['Row'],
  'id' | 'title' | 'body' | 'created_at' | 'read_at' | 'action_url' | 'notification_type' | 'metadata'>;

export const studentNotificationTypes = {
  absence: 'STUDENT_ABSENCE_LOGGED',
  sessionChanged: 'STUDENT_SESSION_CHANGED',
  sessionReminder: 'STUDENT_SESSION_REMINDER',
  classChanged: 'STUDENT_CLASS_CHANGED',
  invoiceOverdue: 'INVOICE_OVERDUE',
  interviewRound: 'interview_round',
  interviewMockResult: 'interview_mock_result_released',
  interviewPerformanceReview: 'interview_performance_review_released',
} as const;

export const studentReminderMinutes = [15, 30, 60, 120, 1440] as const;
export type StudentReminderMinutes = (typeof studentReminderMinutes)[number];
export const defaultStudentReminderMinutes: StudentReminderMinutes = 60;

export function isStudentReminderMinutes(value: unknown): value is StudentReminderMinutes {
  return typeof value === 'number' && studentReminderMinutes.some((minutes) => minutes === value);
}

const sessionTypes = new Set<string>([
  studentNotificationTypes.absence,
  studentNotificationTypes.sessionChanged,
  studentNotificationTypes.sessionReminder,
]);

const sessionIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export function studentNotificationAction(input: {
  actionUrl?: unknown;
  type?: unknown;
  metadata?: unknown;
}) {
  const action = typeof input.actionUrl === 'string' ? input.actionUrl : null;
  const isSessionNotification = typeof input.type === 'string' && sessionTypes.has(input.type);
  if (isSessionNotification && (!action || action === '/classes')) {
    const sessionId = input.metadata && typeof input.metadata === 'object' && 'sessionId' in input.metadata
      ? input.metadata.sessionId : null;
    return typeof sessionId === 'string' && sessionIdPattern.test(sessionId)
      ? `/classes?session=${sessionId}`
      : '/classes';
  }
  if (!action && input.type === studentNotificationTypes.classChanged) return '/classes';
  if (!action && input.type === studentNotificationTypes.invoiceOverdue) return '/billing';
  return action;
}

import type { Tables } from '@altitutor/shared';

/**
 * Action type for absence logging
 */
export type AbsenceAction = 'reschedule' | 'credit';

export type AbsenceReasonCategory = 'approved_absence' | 'extended_absence' | 'admin_discretion';

/**
 * Operation structure for API submission
 */
export interface LegacyAbsenceOperation {
  student_id: string;
  original_sessions_students_id: string;
  action: AbsenceAction;
  target_session_id?: string; // Required for reschedule, not for credit
}

export type OriginalAbsenceBillingTreatment = 'charge' | 'credit';

export type IndependentAbsenceOperation = {
  student_id: string;
  original_sessions_students_id: string;
  expected_updated_at?: string | null;
  reason_note?: string;
  policy_override?: boolean;
} & (
  | { mode: 'log' | 'edit'; billing_treatment: OriginalAbsenceBillingTreatment; target_session_id: string | null }
  | { mode: 'clear' }
);

export type AbsenceOperation = LegacyAbsenceOperation | IndependentAbsenceOperation;

export interface AbsenceReason {
  category: AbsenceReasonCategory;
  note?: string;
}

/**
 * Operation structure for undo API submission
 */
export interface UndoAbsenceOperation {
  student_id: string;
  original_sessions_students_id: string;
  action: AbsenceAction;
}

/**
 * UI state for tracking user decisions during the wizard
 */
export interface AbsenceDecision {
  sessionId: string;
  sessionsStudentsId: string;
  action: AbsenceAction | null;
  targetSessionId?: string; // For reschedule action
  originalBillingTreatment?: OriginalAbsenceBillingTreatment;
}

/**
 * Session data with additional info for reschedule options
 */
export interface RescheduleSession extends Tables<'sessions'> {
  class?: Tables<'classes'> | null;
  subject?: Tables<'subjects'> | null;
  studentCount?: number;
}

/**
 * Student's session with enrollment details
 */
export interface StudentSession extends Tables<'sessions'> {
  class?: Tables<'classes'> | null;
  subject?: Tables<'subjects'> | null;
  sessionsStudentsId: string; // The ID from sessions_students table
  assignmentUpdatedAt?: string | null;
  plannedAbsence?: boolean;
  originalBillingTreatment?: OriginalAbsenceBillingTreatment;
  replacement?: RescheduleSession | null;
  replacementAssignmentId?: string | null;
  replacementPlannedAbsence?: boolean;

}

/**
 * Response from the API
 */
export interface LogAbsencesResponse {
  success: boolean;
  data?: unknown;
  error?: string;
  billing?: {
    status: 'not_required' | 'processed' | 'queued';
    claimed?: number;
    succeeded?: number;
    failed?: number;
  };
  warning?: string;
}

export type AbsenceBillingStatus = NonNullable<LogAbsencesResponse['billing']>['status'];

/**
 * Response from undo absences API
 */
export interface UndoAbsencesResponse {
  success: boolean;
  data?: unknown;
  error?: string;
}

/**
 * Parameters for fetching available reschedule sessions
 */
export interface GetRescheduleSessionsParams {
  originalSessionId: string;
  studentId: string;
  dateRangeDays: number; // +/- days from original session
}

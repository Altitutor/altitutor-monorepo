import 'server-only';
import { z } from 'zod';

const person = z.guid();
const date = z.iso.date().describe('Adelaide calendar date. Effective at the start of that day.');
const reason = z.string().trim().min(1).max(1000);

export const agentAttendanceWrites = {
  enrol_admin_student: {
    description: 'Enrol an eligible Student in one named Class from an Adelaide date. Resolve the active Class and Student and check existing enrolments first.',
    schema: z.strictObject({ id: z.guid().describe('Class ID'), student_id: person, effective_date: date }),
  },
  unenrol_admin_student: {
    description: 'End the exact current Class enrolment. Resolve the Class, Student and enrolment ID. Ask for a reason and the first excluded Adelaide date. Existing corrections go to the Class enrolment workflow.',
    schema: z.strictObject({ id: z.guid().describe('Class ID'), student_id: person, enrolment_id: z.guid(), effective_date: date, reason }),
  },
  log_admin_student_absence: {
    description: 'Log planned absences for one Student using the original Session assignment IDs. Confirm the notice decision and original charge or credit for each. A paid replacement requires credit on the original; Homework Help is free and independent of original billing. Corrections use Manage absence in Session Details.',
    schema: z.strictObject({
      id: person.describe('Student ID'),
      notice: z.enum(['unspecified', 'extended', 'late', 'declined']),
      reasonCategory: z.enum(['approved_absence', 'extended_absence', 'admin_discretion']).optional()
        .describe('The ordinary AdminWeb workflow derives the category from the selected notice.'),
      operations: z.array(z.strictObject({
        original_sessions_students_id: z.guid(),
        billing_treatment: z.enum(['charge', 'credit']),
        target_session_id: z.guid().nullable(),
        reason_note: reason.optional(),
      })).min(1).max(20),
    }),
  },
  log_admin_staff_absence: {
    description: 'Log an absence or swap one Staff member on specific original Session assignments. Resolve the original and, for swaps, the chosen eligible replacement. Corrections use the Staff absence workflow.',
    schema: z.strictObject({
      id: person.describe('Original Staff ID'),
      operations: z.array(z.discriminatedUnion('action', [
        z.strictObject({ action: z.literal('log'), original_sessions_staff_id: z.guid() }),
        z.strictObject({ action: z.literal('swap'), original_sessions_staff_id: z.guid(), replacement_staff_id: person }),
      ])).min(1).max(20),
    }),
  },
} as const;

import 'server-only';
import type { Enums } from '@altitutor/shared';
import { z } from 'zod';

const uuid = z.guid();
const name = z.string().trim().min(1).max(160);
const phone = z.string().trim().max(40).nullable().optional();
const person = z.strictObject({
  first_name: name,
  last_name: z.string().trim().max(160),
  email: z.email().max(320).nullable().optional(),
});
const availability = {
  availability_monday: z.boolean().optional(), availability_tuesday: z.boolean().optional(),
  availability_wednesday: z.boolean().optional(), availability_thursday: z.boolean().optional(),
  availability_friday: z.boolean().optional(), availability_saturday_am: z.boolean().optional(),
  availability_saturday_pm: z.boolean().optional(), availability_sunday_am: z.boolean().optional(),
  availability_sunday_pm: z.boolean().optional(),
};
const student = person.extend({
  ...availability,
  phone,
  birthday: z.iso.date().nullable().optional(),
  school: z.string().trim().max(160).nullable().optional(),
  curriculum: z.enum(['SACE','IB','PRESACE','PRIMARY','MEDICINE'] satisfies Enums<'subject_curriculum'>[]).nullable().optional(),
  year_level: z.int().min(1).max(12).nullable().optional(),
});
const parent = person.extend({ phone });
const staff = person.extend({
  ...availability,
  last_name: name,
  phone_number: phone,
  birthday: z.iso.date().nullable().optional(),
  office_key_number: z.int().nonnegative().nullable().optional(),
  has_parking_remote: z.enum(['VIRTUAL', 'PHYSICAL', 'NONE']).nullable().optional(),
  drafting_availability: z.boolean().optional(),
  trial_session_availability: z.boolean().optional(),
  subsidy_interview_availability: z.boolean().optional(),
});
const billingType = z.enum(['CLASS','EXAM_COURSE','DRAFTING'] satisfies Enums<'billing_type'>[]).nullable();
const clockTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/);
const scheduleWindow = {
  session_type: z.enum(['CLASS', 'HOMEWORK_HELP']),
  subject_id: uuid.nullable(),
  billing_type: billingType,
  cohort_label: z.string().trim().max(160),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  start_date: z.iso.date(),
  end_date: z.iso.date(),
  effective_from: z.iso.date(),
  timezone: z.string().trim().min(1).max(80).describe('IANA timezone for the Class timetable'),
};
const sessionTimes = {
  start_time: clockTime, end_time: clockTime,
  room: z.string().trim().max(160).nullable(),
};
const schedule = z.discriminatedUnion('schedule_type', [z.strictObject({
  ...scheduleWindow,
  schedule_type: z.literal('RECURRING'),
  frequency_weeks: z.union([z.literal(1), z.literal(2)]),
  anchor_date: z.iso.date(),
  recurring_rows: z.array(z.strictObject({
    day_of_week: z.int().min(0).max(6),
    ...sessionTimes,
  })).min(1).max(14),
}), z.strictObject({
  ...scheduleWindow,
  schedule_type: z.literal('CUSTOM'),
  custom_sessions: z.array(z.strictObject({ date: z.iso.date(), ...sessionTimes })).min(1).max(50),
})]);
const occurrence = z.strictObject({
  type: z.enum(['CLASS', 'HOMEWORK_HELP', 'DRAFTING', 'EXAM_COURSE', 'ADMIN_MEETING']),
  start_at: z.iso.datetime({ offset: true }),
  end_at: z.iso.datetime({ offset: true }),
  subject_id: uuid.nullable(),
  class_id: uuid.nullable(),
  billing_type: billingType,
});
const parentRelationship = z.strictObject({ id: uuid.describe('Parent ID'), student_id: uuid });
const classStaff = z.strictObject({ id: uuid.describe('Class ID'), staff_id: uuid, effective_date: z.iso.date() });
const sessionParticipant = z.strictObject({ id: uuid.describe('Session ID'), person_id: uuid });

export const staffCreationHandoff = z.strictObject({
  reviewInStaff: z.enum(['role', 'status', 'login']).describe('The request explicitly requires a selectable role, status, or account. Open the native Staff creation workflow without proposing a write.'),
});

export const agentProfileRosterWrites = {
  create_admin_student: {
    description: 'Create an ordinary Student profile with the existing Trial default. Resolve possible matches first. Active conversion, login, Class enrolment and Parent linking are separate actions.',
    schema: z.strictObject({ profile: student }),
  },
  change_admin_student: {
    description: 'Patch only ordinary Student profile fields. Use the Student record for name, email, account, identity or status changes.',
    schema: z.strictObject({ id: uuid, profile: student.partial() }),
  },
  create_admin_parent: {
    description: 'Create a Parent profile after checking for an existing identity. Use the separate tool to link a Student.',
    schema: z.strictObject({ profile: parent }),
  },
  change_admin_parent: {
    description: 'Edit ordinary Parent details without changing Student relationships. Email changes can affect future invoice routing.',
    schema: z.strictObject({ id: uuid, profile: parent.partial() }),
  },
  create_admin_staff: {
    description: 'Create an ordinary Staff record with the existing active Tutor defaults. For an explicit login, role or status request, use reviewInStaff to open native Staff creation without proposing default fields.',
    schema: z.union([z.strictObject({ profile: staff }), staffCreationHandoff]),
  },
  change_admin_staff: {
    description: 'Edit Staff profile and availability only. Use the AdminWeb Staff or identity workflow for role, status, login and account changes.',
    schema: z.strictObject({ id: uuid, profile: staff.partial() }),
  },
  link_admin_parent: {
    description: 'Link the verified Parent and Student. Resolve both records and current relationships first.',
    schema: parentRelationship,
  },
  unlink_admin_parent: {
    description: 'Unlink only the verified Parent and Student pair.',
    schema: parentRelationship,
  },
  create_admin_class: {
    description: 'Create a Class or Homework Help offering through the timetable preview. Resolve subject, schedule, timezone, status and billing inputs before proposing.',
    schema: z.strictObject({ schedule }),
  },
  change_admin_class: {
    description: 'Review a complete Class schedule with the requested fields changed and other values preserved. Read the current offering and timetable first.',
    schema: z.strictObject({ id: uuid, schedule }),
  },
  add_admin_class_staff: {
    description: 'Assign the specified Staff member at Class level from an Adelaide effective date.',
    schema: classStaff,
  },
  remove_admin_class_staff: {
    description: 'End the specified Class Staff assignment from an Adelaide effective date; protected swaps and absences remain.',
    schema: classStaff,
  },
  create_admin_session: {
    description: 'Create one Session occurrence. Resolve the exact time, Class if applicable, subject and billing. Specialised bookings use their AdminWeb workflow.',
    schema: z.strictObject({ session: occurrence }),
  },
  change_admin_session: {
    description: 'Edit the selected fields of one Session occurrence. Ask whether to allow the normal automated schedule-change texts. Protected records and series changes use their existing AdminWeb workflow.',
    schema: z.strictObject({
      id: uuid,
      session: occurrence.partial().extend({ type: occurrence.shape.type.or(z.enum(['TRIAL_SESSION', 'SUBSIDY_INTERVIEW', 'CHECK_IN'])).optional() }),
      send_automated_texts: z.boolean().describe('The operator’s explicit choice for routine schedule-change texts'),
    }),
  },
  add_admin_session_student: {
    description: 'Add the eligible Student to one exact Session.',
    schema: sessionParticipant,
  },
  remove_admin_session_student: {
    description: 'Remove an unprotected Student assignment from one exact Session.',
    schema: sessionParticipant,
  },
  add_admin_session_staff: {
    description: 'Add the specified Staff member to an exact Session with the confirmed role.',
    schema: sessionParticipant.extend({ role: z.enum(['MAIN_TUTOR','SECONDARY_TUTOR','TRIAL_TUTOR','CHECK_IN_HOST','CHECK_IN_RECEIVER']) }),
  },
  remove_admin_session_staff: {
    description: 'Remove an unprotected Staff assignment from one exact Session.',
    schema: sessionParticipant,
  },
};

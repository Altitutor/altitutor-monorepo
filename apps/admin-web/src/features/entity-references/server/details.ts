import "server-only";
import { BUSINESS_TIMEZONE } from "@altitutor/shared";
import { PRIORITY_OPTIONS } from "@/shared/constants/entity-properties";
import type { Database } from "@altitutor/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emailMessageSchema } from "@/features/email/types";
import type { ReferenceDetails } from "../types";
import { studentAccountAction } from "@/features/students/utils/studentAccountAction";
import {
  deriveStaffAttendanceStatus,
  deriveStudentAttendanceStatus,
} from "@/features/sessions/utils/attendanceDerivation";

async function read<T>(
  query: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<T> {
  const result = await query;
  if (result.error) throw new Error("Reference data unavailable");
  return result.data;
}
const person = (
  row: { first_name: string | null; last_name: string | null } | null,
) => (row ? [row.first_name, row.last_name].filter(Boolean).join(" ") : "");
const list = (values: (string | null | undefined)[]) =>
  values.filter(Boolean).join(", ") || "None";
const date = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString("en-AU") : "Not set";
const priority = (value: number) =>
  PRIORITY_OPTIONS.find((option) => option.value === value)?.label ??
  "No priority";
const field = (label: string, value: string | number | null | undefined) => ({
  label,
  value: String(value ?? "Not set"),
});

/** Small, explicitly selected display projections; never return complete business rows to a hover card. */
export async function referenceDetails(
  db: SupabaseClient<Database>,
  type: string,
  id: string,
): Promise<ReferenceDetails | null> {
  const now = new Date().toISOString();
  switch (type) {
    case "student": {
      const row = await read(
        db
          .from("students")
          .select("first_name,last_name,status,year_level,user_id,deleted_at,email")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const links = await read(
        db
          .from("classes_students")
          .select("classes(short_name)")
          .eq("student_id", id)
          .lte("enrolled_at", now)
          .or(`unenrolled_at.is.null,unenrolled_at.gt.${now}`),
      );
      return {
        title: person(row),
        status: row.status,
        actionState: { personEmail: row.email, deleted: Boolean(row.deleted_at), accountLabel: studentAccountAction(row).label, accountAvailable: !row.deleted_at && (studentAccountAction(row).type !== "details" || row.status === null) },
        fields: [
          field("Year level", row.year_level),
          field(
            "Classes",
            list((links ?? []).map((link) => link.classes?.short_name)),
          ),
        ],
      };
    }
    case "parent": {
      const row = await read(
        db
          .from("parents")
          .select("first_name,last_name,email")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const links = await read(
        db
          .from("parents_students")
          .select("students(id,first_name,last_name)")
          .eq("parent_id", id),
      );
      const linkedStudents = (links ?? []).flatMap(({ students }) => students
        ? [{ id: students.id, name: person(students) }]
        : []);
      return {
        title: person(row),
        fields: [field("Students", list(linkedStudents.map(({ name }) => name)))],
        linkedStudents,
        actionState: { personEmail: row.email },
      };
    }
    case "staff": {
      const row = await read(
        db
          .from("staff")
          .select("first_name,last_name,status,role,user_id,email")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const links = await read(
        db
          .from("classes_staff")
          .select("classes(short_name)")
          .eq("staff_id", id)
          .lte("assigned_at", now)
          .or(`unassigned_at.is.null,unassigned_at.gt.${now}`),
      );
      return {
        title: person(row),
        status: row.status,
        actionState: { personEmail: row.email, accountLabel: row.user_id ? "Send password reset" : "Send invite", accountAvailable: true },
        fields: [
          field("Role", row.role),
          field(
            "Classes",
            list((links ?? []).map((link) => link.classes?.short_name)),
          ),
        ],
      };
    }
    case "class": {
      const row = await read(
        db
          .from("classes")
          .select(
            "short_name,long_name,status,schedule_summary_long,subjects(name,short_name)",
          )
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const [students, staff] = await Promise.all([
        read(
          db
            .from("classes_students")
            .select("students(first_name,last_name)")
            .eq("class_id", id)
            .lte("enrolled_at", now)
            .or(`unenrolled_at.is.null,unenrolled_at.gt.${now}`),
        ),
        read(
          db
            .from("classes_staff")
            .select(
              "staff!class_assignments_staff_id_fkey(first_name,last_name)",
            )
            .eq("class_id", id)
            .lte("assigned_at", now)
            .or(`unassigned_at.is.null,unassigned_at.gt.${now}`),
        ),
      ]);
      return {
        title: row.long_name || row.short_name || (row.subjects?.name ? `${row.subjects.name} class` : "Class"),
        status: row.status,
        fields: [
          field("Subject", row.subjects?.short_name || row.subjects?.name),
          field("Scheduled offerings", row.schedule_summary_long),
          field(
            `Students (${students?.length ?? 0})`,
            list((students ?? []).map((link) => person(link.students))),
          ),
          field(`Staff (${staff?.length ?? 0})`, list((staff ?? []).map((link) => person(link.staff)))),
        ],
      };
    }
    case "session": {
      const row = await read(
        db
          .from("sessions")
          .select(
            "short_name,long_name,status,type,start_at,end_at,subjects(name,short_name)",
          )
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const [students, staff, log] = await Promise.all([
        read(
          db
            .from("sessions_students")
            .select("id,student_id,planned_absence,is_rescheduled,is_credited,credited_at,was_trial,students(id,first_name,last_name)")
            .eq("session_id", id),
        ),
        read(
          db
            .from("sessions_staff")
            .select("id,staff_id,planned_absence,is_swapped,was_trial,swapped_sessions_staff_id,staff!sessions_staff_staff_id_fkey(id,first_name,last_name)")
            .eq("session_id", id),
        ),
        read(
          db
            .from("tutor_logs")
            .select("id")
            .eq("session_id", id)
            .is("deleted_at", null)
            .maybeSingle(),
        ),
      ]);
      const swapIds = (staff ?? []).flatMap((member) => member.swapped_sessions_staff_id ? [member.swapped_sessions_staff_id] : []);
      const swaps = swapIds.length ? await read(db.from("sessions_staff").select("id,staff!sessions_staff_staff_id_fkey(id,first_name,last_name)").in("id", swapIds)) : [];
      const logged = Boolean(log?.id);
      const [studentAttendance, staffAttendance] = logged && log
        ? await Promise.all([
            read(db.from("tutor_logs_student_attendance").select("student_id,attended,students(id,first_name,last_name)").eq("tutor_log_id", log.id)),
            read(db.from("tutor_logs_staff_attendance").select("staff_id,attended,staff!tutor_logs_staff_attendance_staff_id_fkey(id,first_name,last_name)").eq("tutor_log_id", log.id)),
          ])
        : [[], []];
      const plannedStudentIds = new Set((students ?? []).map((row) => row.student_id));
      const plannedStaffIds = new Set((staff ?? []).map((row) => row.staff_id));
      const studentAttendanceById = new Map((studentAttendance ?? []).map((row) => [row.student_id, row]));
      const staffAttendanceById = new Map((staffAttendance ?? []).map((row) => [row.staff_id, row]));
      const context = { hasTutorLog: logged, plannedStudentIds };
      const people = [
        ...(students ?? []).flatMap((row) => {
          if (!row.students) return [];
          const actual = studentAttendanceById.get(row.student_id);
          const derived = deriveStudentAttendanceStatus(
            {
              student_id: row.student_id,
              sessions_students_id: row.id,
              planned_absence: row.planned_absence,
              is_rescheduled: row.is_rescheduled,
              is_credited: row.is_credited,
              credited_at: row.credited_at,
              was_trial: row.was_trial,
              actual_attended: actual?.attended ?? null,
            },
            context,
          );
          return [{
            role: "Student" as const,
            id: row.students.id,
            name: person(row.students),
            plannedStatus: derived.plannedStatus,
            actualAttended: actual?.attended ?? null,
          }];
        }),
        ...(staff ?? []).flatMap((row) => {
          if (!row.staff) return [];
          const actual = staffAttendanceById.get(row.staff_id);
          const derived = deriveStaffAttendanceStatus(
            {
              planned_absence: row.planned_absence,
              is_swapped: row.is_swapped,
              swapped_staff: swaps?.find((swap) => swap.id === row.swapped_sessions_staff_id)?.staff ?? null,
              was_trial: row.was_trial,
              actual_attended: actual?.attended ?? null,
            },
            context,
          );
          return [{
            role: "Staff" as const,
            id: row.staff.id,
            name: person(row.staff),
            plannedStatus: derived.plannedStatus,
            actualAttended: actual?.attended ?? null,
          }];
        }),
        ...(studentAttendance ?? []).flatMap((row) =>
          row.students && !plannedStudentIds.has(row.student_id)
            ? [{
                role: "Student" as const,
                id: row.students.id,
                name: person(row.students),
                plannedStatus: "unplanned",
                actualAttended: row.attended,
              }]
            : [],
        ),
        ...(staffAttendance ?? []).flatMap((row) =>
          row.staff && !plannedStaffIds.has(row.staff_id)
            ? [{
                role: "Staff" as const,
                id: row.staff.id,
                name: person(row.staff),
                plannedStatus: "unplanned",
                actualAttended: row.attended,
              }]
            : [],
        ),
      ];
      const time = (value: string | null) =>
        value
          ? new Date(value).toLocaleTimeString("en-AU", {
              hour: "numeric",
              minute: "2-digit",
              timeZone: BUSINESS_TIMEZONE,
            })
          : "Not set";
      return {
        title: row.long_name || row.short_name || "Session",
        status: row.status,
        actionState: { sessionType: row.type },
        fields: [
          field("Subject", row.subjects?.short_name || row.subjects?.name),
          field(
            "Day",
            row.start_at
              ? new Date(row.start_at).toLocaleDateString("en-AU", {
                  weekday: "long",
                  day: "numeric",
                  month: "short",
                  timeZone: BUSINESS_TIMEZONE,
                })
              : null,
          ),
          field("Time", `${time(row.start_at)} – ${time(row.end_at)}`),

        ],
        people,
        logged,
      };
    }
    case "task": {
      const row = await read(
        db
          .from("tasks")
          .select(
            "title,status,priority,due_date,staff!tasks_assigned_to_fkey(first_name,last_name),projects(name),issues(name)",
          )
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      return {
        title: row.title,
        status: row.status,
        fields: [
          field("Priority", priority(row.priority ?? 0)),
          field("Assignee", person(row.staff) || "Unassigned"),
          field("Due date", date(row.due_date)),
          ...(row.projects ? [field("Project", row.projects.name)] : []),
          ...(row.issues ? [field("Issue", row.issues.name)] : []),
        ],
      };
    }
    case "issue": {
      const row = await read(
        db
          .from("issues")
          .select("name,status,priority,due_date")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      return {
        title: row.name,
        status: row.status,
        fields: [
          field("Priority", priority(row.priority)),
          field("Due date", date(row.due_date)),
        ],
      };
    }
    case "project": {
      const row = await read(
        db
          .from("projects")
          .select("name,status,priority,start_date,target_date")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const members = await read(
        db
          .from("project_members")
          .select("staff!project_members_staff_id_fkey(first_name,last_name)")
          .eq("project_id", id),
      );
      return {
        title: row.name,
        status: row.status,
        fields: [
          field("Priority", priority(row.priority ?? 0)),
          field("Start date", date(row.start_date)),
          field("Target date", date(row.target_date)),
          field(
            "Members",
            list((members ?? []).map((link) => person(link.staff))),
          ),
        ],
      };
    }
    case "message": {
      const row = await read(
        db
          .from("messages")
          .select("body,status,from_number_e164,to_number_e164,conversation_id,imessage_guid,direction,sent_at,created_at")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) return null;
      const contacts = await read(db.from('contacts')
        .select('phone_e164,students(first_name,last_name),parents(first_name,last_name),staff(first_name,last_name)')
        .in('phone_e164', [row.from_number_e164, row.to_number_e164].filter((phone): phone is string => Boolean(phone))));
      const contactName = (phone: string | null) => {
        const contact = (contacts ?? []).find((item) => item.phone_e164 === phone);
        return person(contact?.students ?? contact?.parents ?? contact?.staff ?? null) || phone;
      };
      return {
        title: row.body.slice(0, 80) || "Message",
        status: row.status,
        actionState: { message: { hasImessage: Boolean(row.imessage_guid), own: row.direction === "OUTBOUND", sentAt: row.sent_at, createdAt: row.created_at } },
        fields: [
          field("From", contactName(row.from_number_e164)),
          field("To", contactName(row.to_number_e164)),
          field("Message", row.body.slice(0, 500)),
        ],
        destination: {
          kind: "messages",
          id: row.conversation_id,
          title: "Messages",
          query: `conversation=${encodeURIComponent(row.conversation_id)}&message=${encodeURIComponent(id)}`,
        },
      };
    }
    case "email": {
      let row = await read(
        db
          .from("email_messages")
          .select("id,thread_id,data")
          .eq("id", id)
          .maybeSingle(),
      );
      if (!row) row = await read(db.from('email_messages').select('id,thread_id,data').eq('thread_id', id).eq('removed', false).order('occurred_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle());
      if (!row) {
        const thread = await read(db.from('email_threads').select('id').eq('id', id).maybeSingle());
        return thread ? { title: 'Email conversation', fields: [], actionState: { emailActionAvailable: false }, destination: { kind: 'email', id, title: 'Email', query: '' } } : null;
      }
      const email = emailMessageSchema.parse(row.data);
      return {
        title: email.subject || "No subject",
        actionState: { emailMessageId: row.id, emailActionAvailable: true },
        fields: [
          field(
            "From",
            email.senderName
              ? `${email.senderName} <${email.sender}>`
              : email.sender,
          ),
          field("To", list(email.to)),
          field("Subject", email.subject || "No subject"),
          field("Email", email.bodyText.slice(0, 500)),
        ],
        destination: {
          kind: "email",
          id: row.thread_id,
          title: email.subject || "Email",
          query: `message=${encodeURIComponent(row.id)}`,
        },
      };
    }
    case "note":
    case "document": {
      const row = await read(
        db.from("notes_documents").select("title").eq("id", id).maybeSingle(),
      );
      return row
        ? { title: row.title || "Untitled document", fields: [] }
        : null;
    }
    case "subject": {
      const row = await read(
        db
          .from("subjects")
          .select("name,long_name,short_name,curriculum")
          .eq("id", id)
          .maybeSingle(),
      );
      return row
        ? {
            title: row.long_name || row.short_name || row.name,
            fields: [field("Curriculum", row.curriculum)],
          }
        : null;
    }
    case "topic": {
      const row = await read(
        db.from("topics").select("name,code").eq("id", id).maybeSingle(),
      );
      return row
        ? { title: `${row.code} ${row.name}`.trim(), fields: [] }
        : null;
    }
    case "adminShift":
    case "admin-shift": {
      const row = await read(
        db
          .from("admin_shifts")
          .select("status,start_time,end_time")
          .eq("id", id)
          .maybeSingle(),
      );
      return row
        ? {
            title: "Admin shift",
            status: row.status,
            fields: [field("Time", `${row.start_time} – ${row.end_time}`)],
          }
        : null;
    }
    case "tutorLog":
    case "tutor-log": {
      const row = await read(
        db
          .from("tutor_logs")
          .select("session_id,session_type")
          .eq("id", id)
          .maybeSingle(),
      );
      return row
        ? {
            title: "Tutor log",
            fields: [field("Session type", row.session_type)],
            href: `/sessions/${encodeURIComponent(row.session_id)}`,
          }
        : null;
    }
    case "workspace-file": {
      const row = await read(db.from("vadmin_workspace_files")
        .select("filename,mimetype,teaching_resource").eq("id", id).is("deleted_at", null).maybeSingle());
      return row ? {
        title: row.filename || "File",
        fields: [
          field("Type", row.mimetype),
          field("Publication", row.teaching_resource ? "Published teaching resource" : "Internal"),
        ],
        href: `/files/items/${encodeURIComponent(id)}`,
      } : null;
    }
    case "file": {
      const row = await read(
        db
          .from("topics_files")
          .select("code,files(filename),topics(name)")
          .eq("id", id)
          .maybeSingle(),
      );
      return row
        ? {
            title: row.files?.filename || row.code || "File",
            fields: [field("Topic", row.topics?.name)],
          }
        : null;
    }
    case "invoice": {
      const row = await read(db.from('invoices')
        .select('stripe_invoice_number,status,total_cents,amount_due_cents,amount_paid_cents,currency,hosted_invoice_url,stripe_invoice_id,invoice_pdf')
        .eq('id', id).is('deleted_at', null).maybeSingle());
      if (!row) return null;
      const [items, credits] = await Promise.all([
        read(db.from('invoice_items').select('id,description,amount_cents').eq('invoice_id', id).is('deleted_at', null).order('id')),
        read(db.from('credit_notes').select('id,amount_cents,status,reason').eq('invoice_id', id).order('id')),
      ]);
      const money = (cents: number) => new Intl.NumberFormat('en-AU', { style: 'currency', currency: row.currency }).format(cents / 100);
      return {
        title: row.stripe_invoice_number || 'Invoice',
        status: row.status,
        actionState: { hasPaymentPage: Boolean(row.hosted_invoice_url), hasStripeInvoice: Boolean(row.stripe_invoice_id), hasPdf: Boolean(row.invoice_pdf) },
        fields: [
          ...(items ?? []).map((item, index) => field(`Line item ${index + 1}`, `${item.description} — ${money(item.amount_cents)}`)),
          field('Total', row.total_cents == null ? 'Unavailable' : money(row.total_cents)),
          field('Amount paid', money(row.amount_paid_cents)),
          ...(credits ?? []).map((credit, index) => field(`Credit note ${index + 1}`, `${money(credit.amount_cents)} · ${credit.status}${credit.reason ? ` · ${credit.reason}` : ''}`)),
          ...(!credits?.length ? [field('Credit notes', 'None')] : []),
        ],
      };
    }
    default:
      return null;
  }
}

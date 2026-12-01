import "server-only";
import { addDays, formatISO } from "date-fns";
import { z } from "zod";
import { emailAccess } from "@/features/email/server/auth";
import { emailThreadSchema } from "@/features/email/types";
import { getBookMeetingOptions, type BookMeetingContact } from "@/features/messages/utils/getBookMeetingOptions";
import type { getAdminAiClient } from "@/features/admin-ai/server/settings";
import type { Enquiry, Session, Source, Student, ThreadTarget } from "../suggestions";
import { readQuickReplyProcedures } from "./procedures";

export type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;
export type Correspondence = {
  id: string;
  direction: "inbound" | "outbound";
  at: string;
  text: string;
  recipients?: string[];
  senderId?: string;
};
type Thread = {
  messages: Correspondence[];
  studentIds: string[];
  parentIds: string[];
  contactId: string | null;
  replyAddress?: string;
  senderFilter?: string;
  parentEmailThreadId?: string;
  meetingContact: BookMeetingContact;
};

function stripHistory(text: string) {
  return text
    .split(/\n(?:On [^\n]+wrote:|From: |-{2,} ?Original Message ?-{2,})/i, 1)[0]
    .split("\n").filter((line) => !line.startsWith(">")).join("\n").trim();
}

async function emailThread(target: Extract<ThreadTarget, { kind: "email" }>): Promise<Thread | null> {
  const access = await emailAccess();
  if ("error" in access) return null;
  const { data, error } = await access.db.rpc("email_thread_detail", { p_thread_id: target.id });
  if (error) throw error;
  const thread = emailThreadSchema.safeParse(data).data;
  if (!thread) return null;
  const links = thread.links.filter((link) => link.recordType === "student" || link.recordType === "parent" || link.recordType === "staff");
  const studentIds = links.filter(({ recordType }) => recordType === "student").map(({ recordId }) => recordId);
  const direct = links.filter(({ source }) => source === "direct");
  const person = direct.length === 1 ? direct[0] : links.length === 1 ? links[0] : null;
  let meetingContact: BookMeetingContact = null;
  if (person?.recordType === "student") meetingContact = { students: { id: person.recordId } };
  if (person?.recordType === "parent") meetingContact = { parents: { id: person.recordId } };
  if (person?.recordType === "staff") {
    const { data: staff } = await access.db.from("staff").select("id,role").eq("id", person.recordId).maybeSingle();
    if (staff) meetingContact = { staff };
  }
  const mailbox = access.mailbox.address.toLowerCase();
  const messages = thread.messages.flatMap((message): Correspondence[] => {
    if (message.draft || message.removed || !message.sender) return [];
    const outbound = message.sender.trim().toLowerCase() === mailbox;
    const at = outbound ? message.sentAt : message.receivedAt;
    const text = stripHistory(message.bodyText);
    if (!at) return [];
    return [{
      id: message.id, direction: outbound ? "outbound" : "inbound", at, text: text.slice(0, 1400),
      recipients: outbound ? message.to.map((address) => address.trim().toLowerCase()) : undefined,
    }];
  }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-12);
  const latestIncoming = messages.findLast(({ direction }) => direction === "inbound");
  const replyAddress = thread.messages.find(({ id }) => id === latestIncoming?.id)?.sender.trim().toLowerCase();
  return {
    messages, studentIds, parentIds: [], contactId: null, replyAddress, meetingContact,
    parentEmailThreadId: person?.recordType === "parent" ? target.id : undefined,
  };
}

async function messageThread(db: AdminClient, target: Exclude<ThreadTarget, { kind: "email" }>): Promise<Thread | null> {
  let query = db.from("conversations").select("id,contact_id,is_group_chat,owned_number_id");
  query = target.kind === "contact"
    ? query.eq("contact_id", target.id).eq("is_group_chat", false)
    : query.eq("id", target.id);
  if (target.senderId) query = query.eq("owned_number_id", target.senderId);
  const conversations = await query.order("last_message_at", { ascending: false, nullsFirst: false }).limit(12);
  if (conversations.error) throw conversations.error;
  if (!conversations.data.length) return null;
  const result = await db.from("messages")
    .select("id,conversation_id,body,direction,created_at,received_at,sent_at,delivered_at,from_number_e164,to_number_e164")
    .in("conversation_id", conversations.data.map(({ id }) => id))
    .eq("is_reaction", false)
    .not("status", "in", "(SCHEDULED,QUEUED,SENDING,PENDING,AMBIGUOUS,FAILED,UNDELIVERED,CANCELED,CANCELLED,PAUSED)")
    .order("created_at", { ascending: false, nullsFirst: false }).order("id").limit(18);
  if (result.error) throw result.error;

  const senders = new Map(conversations.data.map((conversation) => [conversation.id, conversation.owned_number_id]));
  const messages = result.data.flatMap((message): Correspondence[] => {
    const outbound = message.direction === "OUTBOUND";
    const at = outbound
      ? message.sent_at ?? message.delivered_at
      : message.received_at ?? message.created_at;
    const text = message.body.trim();
    return at ? [{
      id: message.id, direction: outbound ? "outbound" : "inbound", at, text: text.slice(0, 1400),
      recipients: outbound && !conversations.data[0].is_group_chat ? [message.to_number_e164] : undefined,
      senderId: senders.get(message.conversation_id),
    }] : [];
  }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-12);
  const contactId = conversations.data[0].is_group_chat ? null : conversations.data[0].contact_id;
  const contactSelect = "id,student_id,parent_id,staff_id,phone_e164,staff(role)" as const;
  const incoming = messages.findLast(({ direction }) => direction === "inbound");
  const handle = result.data.find(({ id }) => id === incoming?.id)?.from_number_e164;
  const contacts = contactId
    ? await db.from("contacts").select(contactSelect).eq("id", contactId).is("retired_at", null).limit(2)
    : handle
      ? await db.from("contacts").select(contactSelect).eq("phone_e164", handle).is("retired_at", null).limit(2)
      : null;
  if (contacts?.error) throw contacts.error;
  const contact = contacts?.data.length === 1 ? contacts.data[0] : null;
  const meetingContact = contact && {
    phone_e164: contact.phone_e164,
    students: contact.student_id ? { id: contact.student_id } : null,
    parents: contact.parent_id ? { id: contact.parent_id } : null,
    staff: contact.staff_id ? { id: contact.staff_id, role: contact.staff?.role } : null,
  };
  return {
    messages,
    studentIds: contact?.student_id ? [contact.student_id] : [],
    parentIds: contact?.parent_id ? [contact.parent_id] : [],
    contactId: contact?.id ?? null,
    replyAddress: conversations.data[0].is_group_chat ? undefined : handle ?? undefined,
    senderFilter: target.senderId,
    meetingContact,
  };
}

async function linkedStudents(db: AdminClient, thread: Thread): Promise<Student[]> {
  const ids = new Set(thread.studentIds);
  if (thread.parentIds.length) {
    const links = await db.from("parents_students").select("student_id").in("parent_id", thread.parentIds).limit(16);
    if (links.error) throw links.error;
    for (const { student_id } of links.data) ids.add(student_id);
  }
  if (!ids.size) return [];
  const { data, error } = await db.from("students").select("id,first_name,last_name")
    .in("id", [...ids]).is("deleted_at", null);
  if (error) throw error;
  return data.map(({ id, first_name, last_name }) => ({ id, name: [first_name, last_name].filter(Boolean).join(" ") }));
}

export async function studentSessions(db: AdminClient, students: Student[], at: Date, originalId?: string): Promise<Session[]> {
  if (!students.length) return [];
  const query = db.from("sessions_students")
    .select("student_id,planned_absence,is_credited,is_rescheduled,rescheduled_at,rescheduled_sessions_students_id,session:sessions!inner(id,start_at,deleted_at,status,short_name,subjects(name),classes(subjects(name)))")
    .in("student_id", students.map(({ id }) => id))
    .is("session.deleted_at", null).is("session.calendar_tombstone_until", null).eq("session.status", "ACTIVE");
  const result = originalId
    ? await query.eq("session_id", originalId).limit(1)
    : await query.gte("session.start_at", formatISO(addDays(at, -7)))
      .lte("session.start_at", formatISO(addDays(at, 14))).limit(40);
  if (result.error) throw result.error;
  const replacementIds = result.data.flatMap((row) => row.rescheduled_sessions_students_id ? [row.rescheduled_sessions_students_id] : []);
  const replacements = replacementIds.length
    ? await db.from("sessions_students").select("id,student_id,planned_absence,session:sessions!inner(start_at,deleted_at,status,short_name,long_name,subjects(name),classes(long_name,short_name,cohort_label,subjects(name)))")
      .in("id", replacementIds).is("session.deleted_at", null).is("session.calendar_tombstone_until", null).eq("session.status", "ACTIVE")
    : null;
  if (replacements?.error) throw replacements.error;
  return result.data.flatMap((row) => {
    if (!row.session.start_at) return [];
    const replacement = replacements?.data.find((item) =>
      item.id === row.rescheduled_sessions_students_id && item.student_id === row.student_id && !item.planned_absence);
    return [{
      id: row.session.id,
      studentId: row.student_id,
      startsAt: row.session.start_at,
      subject: row.session.subjects?.name ?? row.session.classes?.subjects?.name ?? row.session.short_name ?? "Session",
      absenceRecorded: row.planned_absence || row.is_credited || row.is_rescheduled,
      replacementAt: replacement?.session.start_at ?? null,
      replacementLabels: [
        replacement?.session.classes?.long_name, replacement?.session.classes?.short_name, replacement?.session.classes?.cohort_label,
        replacement?.session.long_name, replacement?.session.short_name,
      ].filter((label): label is string => Boolean(label)),
      replacementSubject: replacement?.session.subjects?.name ?? replacement?.session.classes?.subjects?.name ?? null,
      replacementRecordedAt: row.rescheduled_at,
    }];
  });
}

const enquirySource = z.object({ handle: z.string(), contactId: z.string().nullish(), parentId: z.string().nullish() });
const enquiryReceipt = z.object({ journeyIds: z.array(z.string()) });
const trialEvidence = z.object({
  trial_session_id: z.string().nullish(),
  trial_attended_at: z.string().nullish(),
  trial_booked_at: z.string().nullish(),
});

async function hasBookedTrial(db: AdminClient, journeyId: string): Promise<boolean> {
  const { data, error } = await db.rpc("onboarding_evidence", { p_journey_id: journeyId });
  if (error) throw error;
  const evidence = trialEvidence.safeParse(data).data;
  return Boolean(evidence?.trial_session_id || evidence?.trial_attended_at || evidence?.trial_booked_at);
}

async function readEnquiry(db: AdminClient, source: Source | null, thread: Thread, students: Student[]): Promise<Enquiry | null> {
  if (!source) return null;
  const [sourceResult, receiptResult] = await Promise.all([
    db.rpc("onboarding_enquiry_source", { p_kind: source.kind, p_id: source.id }),
    db.from("onboarding_enquiry_submissions").select("result").eq("source_kind", source.kind).eq("source_id", source.id).maybeSingle(),
  ]);
  if (sourceResult.error || receiptResult.error) throw sourceResult.error ?? receiptResult.error;
  const validSource = enquirySource.safeParse(sourceResult.data).data;
  const receipt = enquiryReceipt.safeParse(receiptResult.data?.result).data;
  if (receipt?.journeyIds.length) {
    const readiness = await Promise.all(receipt.journeyIds.map((journeyId) => hasBookedTrial(db, journeyId)));
    const pending = receipt.journeyIds.find((_, index) => !readiness[index]);
    return { eligible: Boolean(validSource), journeyId: pending ?? receipt.journeyIds[0], trialBooked: !pending };
  }
  if (!validSource) return null;
  const contactId = validSource.contactId ?? thread.contactId;
  let familyQuery = db.from("onboarding_journeys").select("id").is("closed_at", null).is("student_id", null);
  if (validSource.parentId) familyQuery = familyQuery.eq("enquiry_parent_id", validSource.parentId);
  else if (contactId) familyQuery = familyQuery.eq("contact_id", contactId);
  else familyQuery = familyQuery.eq("enquiry_email", validSource.handle);
  const [family, linkedStudent] = await Promise.all([
    familyQuery.limit(2),
    students.length === 1 && thread.studentIds.includes(students[0].id)
      ? db.from("onboarding_journeys").select("id").is("closed_at", null).eq("student_id", students[0].id).limit(2)
      : null,
  ]);
  if (family.error || linkedStudent?.error) throw family.error ?? linkedStudent?.error;
  const journeyId = family.data.length === 1 ? family.data[0].id
    : linkedStudent?.data.length === 1 ? linkedStudent.data[0].id : null;
  return { eligible: true, journeyId, trialBooked: journeyId ? await hasBookedTrial(db, journeyId) : false };
}

export async function loadQuickReplyContext(db: AdminClient, target: ThreadTarget) {
  const thread = target.kind === "email" ? await emailThread(target) : await messageThread(db, target);
  if (!thread) return null;
  const incoming = thread.messages.findLast(({ direction }) => direction === "inbound");
  const recentOutbound = thread.messages.filter(({ direction }) => direction === "outbound").slice(-3);
  const outgoing = recentOutbound.at(-1);
  const source = incoming ? { kind: target.kind === "email" ? "email" as const : "message" as const, id: incoming.id } : null;
  const students = await linkedStudents(db, thread);
  const at = new Date(incoming?.at ?? outgoing?.at ?? Date.now());
  const [sessions, enquiry, procedures] = await Promise.all([
    studentSessions(db, students, at),
    readEnquiry(db, source, thread, students),
    process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY ? readQuickReplyProcedures(db) : [],
  ]);
  const proximity = (value: string) => Math.abs(Date.parse(value) - at.valueOf());
  sessions.sort((a, b) => proximity(a.startsAt) - proximity(b.startsAt) || a.id.localeCompare(b.id));
  const meetingOptions = getBookMeetingOptions(thread.meetingContact).filter(({ requiresPhoneOwner }) => !requiresPhoneOwner).map(({ kind }) => kind);
  return {
    ...thread,
    students,
    sessions,
    enquiry,
    source,
    outboundId: outgoing?.id ?? null,
    recentOutboundIds: recentOutbound.map(({ id }) => id),
    meetingOptions,
    procedures,
  };
}

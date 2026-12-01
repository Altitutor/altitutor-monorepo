import "server-only";
import { createHash } from "node:crypto";
import type { Tables, TablesUpdate } from "@altitutor/shared";
import { getMailboxPolicy } from "@/features/email/server/config";
import { emailMessageSchema } from "@/features/email/types";
import { getServerSupabaseAdmin } from "@/shared/lib/supabase/server";
import { normalizedEvidence, reviewFollowThrough, type FollowThrough, type Interpretation, type Session } from "../suggestions";
import { studentSessions, type AdminClient, type loadQuickReplyContext } from "./context";

type Context = NonNullable<Awaited<ReturnType<typeof loadQuickReplyContext>>>;
type PromiseRecord = Tables<"admin_quick_reply_follow_through">;
type PromiseInput = Interpretation["followThrough"][number];

const adelaideDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "Australia/Adelaide",
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const hash = (value: string) => createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
const explicitlyWithdrawn = /\b(?:i can (?:make it|attend) after all|no longer need (?:the |a )?make[- ]up|please cancel (?:the |my )?make[- ]up request)\b/i;

function parsePromise(record: PromiseRecord): PromiseInput {
  return {
    sourceId: record.source_id, studentId: record.student_id, sessionId: record.session_id,
    kind: record.kind === "replacement" ? "replacement" : "absence",
    promisedAt: record.promised_at, promisedDay: record.promised_day, promisedClass: record.promised_class,
  };
}

function confirms(body: string, review: FollowThrough, session: Session, studentName: string, allowUnnamed: boolean) {
  if (!review.reply || !session.replacementAt ||
    /\b(sent in error|please disregard|ignore (?:my |the )?(?:earlier|previous|draft) message)\b/i.test(body)) return false;
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  const primary = lines[0]?.match(/^(?:hi|hello|dear)(?: [^.!?]+)?[,]?$/i) ? lines[1] : lines[0];
  if (primary && !/^[>"“'‘’]|\?$/.test(primary) && normalizedEvidence(primary) === normalizedEvidence(review.reply)) return true;

  const original = normalizedEvidence(adelaideDate.format(new Date(session.startsAt)));
  const replacement = normalizedEvidence(adelaideDate.format(new Date(session.replacementAt)));
  return lines.some((line) => {
    const template = /^-\s+(.+?): rescheduled to (.+)$/i.exec(line);
    if (!template || !normalizedEvidence(template[1]).startsWith(original) ||
      normalizedEvidence(template[2]) !== replacement) return false;
    const name = /\(([^()]*)\)$/.exec(template[1])?.[1];
    return name ? normalizedEvidence(name) === normalizedEvidence(studentName) : allowUnnamed;
  });
}

async function sentWorkflowEmail(db: AdminClient, record: PromiseRecord, review: FollowThrough, session: Session, after: string, studentName: string) {
  if (!record.recipient_hash) return false;
  const linkedSessions = await db.from("email_record_links").select("thread_id")
    .eq("record_type", "session").eq("record_id", session.id).limit(25);
  if (!linkedSessions.data?.length) return false;
  const linkedStudents = await db.from("email_record_links").select("thread_id")
    .eq("record_type", "student").eq("record_id", session.studentId)
    .in("thread_id", linkedSessions.data.map(({ thread_id }) => thread_id));
  if (!linkedStudents.data?.length) return false;
  const { data } = await db.from("email_messages").select("id,thread_id,data")
    .in("thread_id", linkedStudents.data.map(({ thread_id }) => thread_id))
    .eq("removed", false).gte("occurred_at", after).order("occurred_at", { ascending: false }).limit(25);
  const sender = getMailboxPolicy().address.toLowerCase();
  return Boolean(data?.some(({ id, thread_id, data: value }) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const message = emailMessageSchema.safeParse({ ...value, id, threadId: thread_id }).data;
    return Boolean(message && !message.draft && message.sentAt && Date.parse(message.sentAt) >= Date.parse(after) &&
      message.sender.trim().toLowerCase() === sender &&
      message.to.some((address) => hash(address) === record.recipient_hash) &&
      confirms(message.bodyText, review, session, studentName, true));
  }));
}

const weekday = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Adelaide", weekday: "long" });
const weekdayPattern = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi;

function withdrawn(context: Context, allRecords: PromiseRecord[], record: PromiseRecord, session: Session) {
  return context.messages.some((message) => {
    if (message.direction !== "inbound" || !explicitlyWithdrawn.test(message.text)) return false;
    const named = context.students.filter(({ name }) => name && message.text.toLowerCase().includes(name.toLowerCase()));
    const student = named.length === 1 ? named[0] : context.students.length === 1 ? context.students[0] : null;
    if (student?.id !== record.student_id) return false;
    const days = [...message.text.matchAll(weekdayPattern)].map((match) => match[1].toLowerCase());
    if (days.length > 1 || (days.length && days[0] !== weekday.format(new Date(session.startsAt)).toLowerCase())) return false;
    const at = Date.parse(message.at);
    const eligible = allRecords.filter((candidate) => {
      if (candidate.student_id !== student.id || Date.parse(candidate.source_at) >= at ||
        (candidate.closed_at && Date.parse(candidate.closed_at) < at)) return false;
      if (!days.length) return true;
      const known = context.sessions.find(({ id, studentId }) => id === candidate.session_id && studentId === student.id);
      return !known || weekday.format(new Date(known.startsAt)).toLowerCase() === days[0];
    });
    return eligible.length === 1 && eligible[0].source_id === record.source_id &&
      eligible[0].session_id === record.session_id && eligible[0].kind === record.kind;
  });
}

async function resolved(db: AdminClient, context: Context, record: PromiseRecord, session: Session, review: FollowThrough | null, allRecords: PromiseRecord[], studentName: string) {
  if (!review && record.kind === "absence" && session.absenceRecorded) return true;
  if (withdrawn(context, allRecords, record, session)) return true;
  if (review?.state !== "confirm") return false;

  const after = new Date(Math.max(Date.parse(record.source_at), Date.parse(session.replacementRecordedAt ?? record.source_at))).toISOString();
  const sentInThread = context.messages.some((message) =>
    message.direction === "outbound" && message.id !== record.source_id && Date.parse(message.at) >= Date.parse(after) &&
    (!record.recipient_hash || message.recipients?.some((address) => hash(address) === record.recipient_hash)) &&
    (message.text.includes("I have processed the following absences for you:") ||
      !message.text.split("\n").some((line) => line.startsWith("-"))) &&
    confirms(message.text, review, session, studentName, allRecords.length === 1 && context.students.length === 1));
  return sentInThread || sentWorkflowEmail(db, record, review, session, after, studentName);
}

export async function reconcileFollowThrough(
  db: AdminClient,
  scope: string,
  context: Context,
  proposed: Interpretation["followThrough"],
): Promise<FollowThrough[]> {
  const proposals = proposed.slice(0, 5).flatMap((promise) => {
    const preview = reviewFollowThrough(context, promise);
    const message = context.messages.find(({ id, direction }) => id === promise.sourceId && direction === "outbound");
    return preview && message ? [{ promise, preview, message }] : [];
  }).sort((a, b) => Date.parse(a.message.at) - Date.parse(b.message.at));

  const admin = getServerSupabaseAdmin();
  if (!admin) return proposals.map(({ preview }) => preview);
  const scopeHash = hash(scope);
  for (const { promise, message } of proposals) {
    const candidate = {
      scope_hash: scopeHash, source_id: message.id, source_at: message.at, student_id: promise.studentId,
      recipient_hash: message.recipients?.length === 1 ? hash(message.recipients[0]) : null,
      sender_id: message.senderId ?? null,
      session_id: promise.sessionId, kind: promise.kind, promised_at: promise.promisedAt, promised_day: promise.promisedDay,
      promised_class: promise.promisedClass?.slice(0, 150) ?? null, closed_at: null,
    } satisfies PromiseRecord;
    await admin.rpc("record_admin_reply_promise", { p_promise: candidate });
  }

  let query = admin.from("admin_quick_reply_follow_through").select("*")
    .eq("scope_hash", scopeHash).is("closed_at", null).order("source_at", { ascending: false });
  if (context.senderFilter) query = query.eq("sender_id", context.senderFilter);
  const { data: records, error } = await query.limit(20);
  if (error) return proposals.map(({ preview }) => preview);

  const withdrawal = context.messages.find((message) => message.direction === "inbound" && explicitlyWithdrawn.test(message.text));
  const history = withdrawal && records.length
    ? await admin.from("admin_quick_reply_follow_through").select("*")
      .eq("scope_hash", scopeHash).gte("closed_at", withdrawal.at).limit(50)
    : null;
  const allRecords = [...records, ...(history?.data ?? [])];
  const reviewed = await Promise.all(records.map(async (record) => {
    const student = context.students.find(({ id }) => id === record.student_id);
    if (!student) return null;
    const session = context.sessions.find(({ id, studentId }) => id === record.session_id && studentId === record.student_id)
      ?? (await studentSessions(db, [student], new Date(record.source_at), record.session_id))[0];
    if (!session) return null;
    const review = reviewFollowThrough({ ...context, outboundId: record.source_id, sessions: [session] }, parsePromise(record));
    if (await resolved(db, context, record, session, review, allRecords, student.name)) {
      const closure: TablesUpdate<"admin_quick_reply_follow_through"> = { closed_at: new Date().toISOString() };
      await admin.from("admin_quick_reply_follow_through").update(closure)
         .eq("scope_hash", scopeHash).eq("source_id", record.source_id)
        .eq("student_id", record.student_id).eq("session_id", record.session_id).eq("kind", record.kind).is("closed_at", null);
      return null;
    }
    const recipientChanged = record.recipient_hash
      ? !context.replyAddress || hash(context.replyAddress) !== record.recipient_hash
      : context.source?.kind === "email";
    return review && recipientChanged ? { ...review, reply: null } : review;
  }));
  return reviewed.filter((review): review is FollowThrough => review !== null);
}

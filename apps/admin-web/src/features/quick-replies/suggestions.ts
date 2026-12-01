import { z } from "zod";
import type { BookMeetingContact } from "@/features/messages/utils/getBookMeetingOptions";

export const sourceKinds = ["email", "message"] as const;
const meetingActions = ["trial", "check-in", "subsidy", "drafting", "staff-interview", "admin-meeting"] as const;
export const actionKinds = ["absence", "enquiry", "placement", "clarify", "follow-up", ...meetingActions] as const;

export const interpretationSchema = z.object({
  reply: z.string().nullable(),
  action: z.object({
    kind: z.enum(actionKinds),
    studentId: z.string().nullable(),
    sessionId: z.string().nullable(),
  }).nullable(),
  followThrough: z.array(z.object({
    sourceId: z.string(),
    studentId: z.string(),
    sessionId: z.string(),
    kind: z.enum(["absence", "replacement"]),
    promisedAt: z.iso.datetime({ offset: true }).nullable(),
    promisedDay: z.iso.date().nullable(),
    promisedClass: z.string().nullable(),
  })),
});
export type Interpretation = z.infer<typeof interpretationSchema>;

export type ThreadTarget =
  | { kind: "email"; id: string }
  | { kind: "contact" | "conversation"; id: string; senderId?: string };
export type Source = { kind: typeof sourceKinds[number]; id: string };
export type Student = { id: string; name: string };
export type Session = {
  id: string;
  studentId: string;
  startsAt: string;
  subject: string;
  absenceRecorded: boolean;
  replacementAt: string | null;
  replacementRecordedAt?: string | null;
  replacementLabels?: string[];
  replacementSubject?: string | null;
};
export type Enquiry = { eligible: boolean; journeyId: string | null; trialBooked: boolean };
type Context = {
  source: Source | null;
  outboundId: string | null;
  recentOutboundIds?: string[];
  students: Student[];
  sessions: Session[];
  enquiry: Enquiry | null;
  meetingOptions?: readonly typeof meetingActions[number][];
  meetingContact?: BookMeetingContact;
  parentEmailThreadId?: string;
};
type AbsenceAction = { kind: "absence"; studentId: string; sessionId: string };
export type SuggestedAction =
  | AbsenceAction
  | { kind: "enquiry"; source: Source }
  | { kind: "existing-enquiry"; journeyId: string }
  | { kind: "placement"; studentId: string; source: Source }
  | { kind: "meeting"; meeting: typeof meetingActions[number]; contact: BookMeetingContact }
  | { kind: "clarify" }
  | { kind: "link-student"; threadId: string }
  | { kind: "follow-up"; source: Source };
export type FollowThrough = {
  id: string;
  sourceId: string;
  state: "open" | "mismatch" | "confirm";
  action: AbsenceAction;
  reply: string | null;
};
export type QuickSuggestions = {
  reply: string | null;
  action: SuggestedAction | null;
  followThrough: FollowThrough[];
};

export const emptySuggestions: QuickSuggestions = { reply: null, action: null, followThrough: [] };
export const adelaideCalendarDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Australia/Adelaide", year: "numeric", month: "2-digit", day: "2-digit",
});
const localTime = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Adelaide",
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "numeric",
  minute: "2-digit",
});
const minutes = (value: string) => Math.floor(Date.parse(value) / 60_000);
export const normalizedEvidence = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function matchSession(context: Context, studentId: string | null, sessionId: string | null) {
  if (!context.students.some((student) => student.id === studentId)) return undefined;
  return context.sessions.find((session) => session.id === sessionId && session.studentId === studentId);
}

function absenceAction(session: Session): AbsenceAction {
  return { kind: "absence", studentId: session.studentId, sessionId: session.id };
}

export function reviewFollowThrough(context: Context, promise: Interpretation["followThrough"][number] | undefined): FollowThrough | null {
  if (!promise || (promise.sourceId !== context.outboundId &&
    !context.recentOutboundIds?.includes(promise.sourceId))) return null;
  const session = matchSession(context, promise.studentId, promise.sessionId);
  if (!session) return null;

  const action = absenceAction(session);
  const pending = {
    id: `${promise.sourceId}:${promise.studentId}:${promise.sessionId}:${promise.kind}`,
    sourceId: promise.sourceId, action, reply: null,
  };
  if (promise.kind === "absence") {
    return session.absenceRecorded ? null : { ...pending, state: "open" };
  }
  if (!session.replacementAt) return { ...pending, state: session.absenceRecorded ? "mismatch" : "open" };
  const promisedClass = promise.promisedClass ? normalizedEvidence(promise.promisedClass) : "";
  const recordedClasses = session.replacementLabels?.map(normalizedEvidence) ?? [];
  if ((promise.promisedAt && minutes(promise.promisedAt) !== minutes(session.replacementAt)) ||
    (promise.promisedDay && promise.promisedDay !== adelaideCalendarDate.format(new Date(session.replacementAt))) ||
    (promisedClass && !recordedClasses.includes(promisedClass)) ||
    (session.replacementSubject && normalizedEvidence(session.replacementSubject) !== normalizedEvidence(session.subject))) {
    return { ...pending, state: "mismatch" };
  }
  return {
    ...pending,
    state: "confirm",
    reply: `The make-up for ${context.students.find(({ id }) => id === session.studentId)?.name ?? "your student"}’s ${localTime.format(new Date(session.startsAt))} class is booked for ${localTime.format(new Date(session.replacementAt))}.`,
  };
}

function reviewAction(context: Context, candidate: Interpretation["action"]): SuggestedAction | null {
  if (!candidate || !context.source) return null;
  const { kind, studentId, sessionId } = candidate;
  if (kind === "absence") {
    const session = matchSession(context, studentId, sessionId);
    if (!session && !context.students.length && context.parentEmailThreadId) {
      return { kind: "link-student", threadId: context.parentEmailThreadId };
    }
    if (!session) return { kind: "clarify" };
    return session.absenceRecorded ? null : absenceAction(session);
  }
  if (kind === "enquiry" || kind === "trial") {
    if (context.enquiry?.trialBooked) return null;
    if (context.enquiry?.journeyId) return { kind: "existing-enquiry", journeyId: context.enquiry.journeyId };
    if (context.enquiry?.eligible) return { kind: "enquiry", source: context.source };
    if (kind === "enquiry") return null;
  }
  if (kind === "placement") {
    return studentId && context.students.some((student) => student.id === studentId)
      ? { kind, studentId, source: context.source } : { kind: "clarify" };
  }
  if (kind === "clarify") return { kind };
  if (kind === "follow-up") return { kind, source: context.source };
  return context.meetingOptions?.includes(kind) ? { kind: "meeting", meeting: kind, contact: context.meetingContact } : null;
}

export function reviewSuggestions(context: Context, interpretation: Interpretation): QuickSuggestions {
  const action = reviewAction(context, interpretation.action);
  const followThrough = interpretation.followThrough.flatMap((promise) => {
    const reviewed = reviewFollowThrough(context, promise);
    return reviewed ? [reviewed] : [];
  });
  let reply = interpretation.reply?.trim().slice(0, 1600) || null;
  if (interpretation.action && !action) reply = null;
  if (action?.kind === "absence" || action?.kind === "link-student") {
    reply = "Thanks for letting us know. We’ll check the make-up options and get back to you.";
  }
  if (action?.kind === "clarify" && interpretation.action?.kind === "absence") {
    reply = "Thanks for letting us know. Could you tell us the student’s name and which class they’ll miss?";
  }
  return { action, reply, followThrough };
}

import "server-only";
import type { Json } from "@altitutor/shared";
import type { AdminClient } from "./context";

const approvedProcedures = [
  {
    id: "2c6d5b51-dc10-4839-a458-980271c4c3c8",
    title: "Communication protocol",
    rule: "Daily AdminStaff handle same-day session requests. Offer a trial or route a new enquiry to the communications lead. Route new subjects and progress requests to the communications lead. Keep class times out of enquiry and new subject replies.",
    topics: /^(incoming text messages|student\/parent absence notification|new student enquiries|new student registration|current student, new subject|parent asking about student progress)\b/i,
  },
  {
    id: "d4cd05e6-35d7-47d8-9129-2f03ad74a9a7",
    title: "Absences",
    rule: "Review the exact student and original session, then review replacement options. Staff decide credit and exceptions in the existing absence workflow. Communicate the new time after the replacement is recorded.",
    topics: /^when rescheduling|^handling student absences/i,
  },
] as const;

function docNode(node: Json) {
  return node && typeof node === "object" && !Array.isArray(node) ? node : null;
}

function children(node: Json): Json[] {
  const content = docNode(node)?.content;
  return Array.isArray(content) ? content : [];
}

function text(node: Json): string {
  const value = docNode(node);
  if (typeof value?.text === "string") return value.text;
  return children(node).map(text).filter(Boolean).join(" ");
}

function findExcerpts(node: Json, topics: RegExp): string[] {
  const type = docNode(node)?.type;
  if (type === "tableRow" || type === "paragraph" || type === "heading") {
    const plain = text(node).trim().replace(/\s+/g, " ");
    return topics.test(plain) ? [plain.slice(0, 300)] : [];
  }
  return children(node).flatMap((child) => findExcerpts(child, topics));
}

export async function readQuickReplyProcedures(db: AdminClient) {
  const { data } = await db.from("notes_documents").select("id,admin_revision,content")
    .in("id", approvedProcedures.map(({ id }) => id)).is("deleted_at", null);
  return approvedProcedures.map(({ id, title, rule, topics }) => {
    const document = data?.find((record) => record.id === id);
    return {
      id,
      title,
      rule,
      revision: document?.admin_revision ?? null,
      excerpts: document ? findExcerpts(document.content, topics).slice(0, 4) : [],
    };
  });
}

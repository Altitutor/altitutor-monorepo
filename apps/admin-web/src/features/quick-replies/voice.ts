import type { QuickReplyChannel } from "./settings";

// Distilled from staff-authored, one-to-one production Messages after excluding
// system templates, scheduled-style boilerplate, announcements and resends.
const altitutorVoice = [
  "Use warm, direct Australian English and everyday contractions.",
  "Acknowledge the family's specific update briefly, then answer it or give one clear next step.",
  "When offering another time, make it easy to decline or suggest another option. When asking for something, name the one detail needed.",
  "Use natural turns such as 'Thanks for letting us know', 'No worries' or 'Let us know what works for you' only where they fit. Avoid canned enthusiasm, formal service language, emojis and repeated punctuation.",
].join(" ");

export function quickReplyVoice(channel: QuickReplyChannel) {
  return [
    altitutorVoice,
    channel === "mail"
      ? "Write an email body with short paragraphs. Leave the greeting, subject and signature to the composer."
      : "Write a short, conversational text reply. Use a single compact paragraph with no email greeting, sign-off, signature or subject.",
  ].join("\n");
}

const subjectLine = /^subject:[^\n]*\n+/i;
const standaloneGreeting = /^(?:(?:hi|hello|hey|dear)(?:[ \t]+[\p{L}\p{M}.'’\-]+){0,4}[,!]|hi|hello|hey)[ \t]*(?:\n+|$)/iu;
const emailSignature = /\n+(?:kind regards|best regards|warm regards|regards|best wishes|sincerely|cheers|thanks|thank you),[ \t]*(?:\n[^\n]+){0,2}$/i;

export function formatQuickReply(channel: QuickReplyChannel, draft: string) {
  const body = draft.replace(/\r\n/g, "\n").trim()
    .replace(subjectLine, "").replace(standaloneGreeting, "").replace(emailSignature, "")
    .trim().slice(0, 1600).trimEnd();
  if (!body) return null;
  if (channel === "messages") return body.replace(/\s*\n\s*/g, " ");
  return `Hi,\n\n${body}`;
}

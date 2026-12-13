import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminAiClient } from "@/features/admin-ai/server/settings";
import { effectiveQuickReplySettings, quickReplyChannel } from "@/features/quick-replies/settings";
import { formatQuickReply } from "@/features/quick-replies/voice";
import { getQuickReplySettings, resolveQuickReplyProfile } from "@/features/quick-replies/server/settings";
import { emptySuggestions, reviewSuggestions } from "@/features/quick-replies/suggestions";
import { loadQuickReplyContext } from "@/features/quick-replies/server/context";
import { reconcileFollowThrough } from "@/features/quick-replies/server/follow-through";
import { generateOnce } from "@/features/quick-replies/server/generations";
import { interpretThread } from "@/features/quick-replies/server/interpret";

export const maxDuration = 30;

const inputSchema = z.object({
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("email"), id: z.string().min(1).max(1600) }),
    z.object({ kind: z.literal("contact"), id: z.guid(), senderId: z.guid().optional() }),
    z.object({ kind: z.literal("conversation"), id: z.guid(), senderId: z.guid().optional() }),
  ]),
  settingsRevision: z.uuid().optional(),
  includeReply: z.boolean().default(false),
  draft: z.string().trim().max(1800).default(""),
});
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const db = await getAdminAiClient();
  if (!db) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
  try {
    return NextResponse.json(effectiveQuickReplySettings(await getQuickReplySettings(db)), { headers });
  } catch {
    return NextResponse.json({ error: "Quick reply settings are temporarily unavailable." }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const db = await getAdminAiClient();
  if (!db) return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return NextResponse.json({ error: "JSON required." }, { status: 415, headers });
  }
  let payload: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 10_000) return NextResponse.json({ error: "Request is too large." }, { status: 413, headers });
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers });
  }
  const parsed = inputSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: "Invalid thread or draft." }, { status: 400, headers });
  const { target, settingsRevision, includeReply, draft } = parsed.data;
  try {
    const channel = quickReplyChannel(target);
    const configuration = effectiveQuickReplySettings(await getQuickReplySettings(db));
    if (settingsRevision && configuration.revision !== settingsRevision) {
      return NextResponse.json({ error: "Quick reply settings changed." }, { status: 409, headers });
    }
    const { enabled, modelProfileId } = configuration[channel];
    if (!enabled) return NextResponse.json(emptySuggestions, { headers });
    const selection = await resolveQuickReplyProfile(db, modelProfileId).catch(() => null);
    const context = await loadQuickReplyContext(db, target, Boolean(selection));
    if (!context) return NextResponse.json(emptySuggestions, { headers });
    const scope = JSON.stringify([target.kind, target.id]);
    const interpretation = await interpretThread(context, draft, { channel, selection }, (input, generate) => generateOnce(scope, input, generate));
    const suggestions = reviewSuggestions(context, interpretation);
    const awaitingReply = context.messages.at(-1)?.direction === "inbound";
    suggestions.reply = !draft && includeReply && awaitingReply && suggestions.reply
      ? formatQuickReply(channel, suggestions.reply) : null;
    if (!draft && !awaitingReply && suggestions.action?.kind !== "link-student") suggestions.action = null;
    suggestions.followThrough = !draft ? await reconcileFollowThrough(db, scope, context, interpretation.followThrough) : [];
    suggestions.followThrough = suggestions.followThrough.map((item) =>
      item.reply ? { ...item, reply: formatQuickReply(channel, item.reply) } : item);
    return NextResponse.json(suggestions, { headers });
  } catch {
    return NextResponse.json({ error: "Suggestions are temporarily unavailable." }, { status: 503, headers });
  }
}

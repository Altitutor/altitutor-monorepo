import type { SupabaseClient } from "@supabase/supabase-js";
import { DailyInterviewProvider } from "../../../interviews/server/daily";
import { UcatCallRoomService } from "./media-room";
import { UcatCallStore } from "./media-store";
import { UcatCallTicketService } from "./media-ticket";

export async function issueUcatCallTicket(db: SupabaseClient, apiKey: string, sessionId: string, actor: { userId: string; role: "student" | "tutor" }) {
  const store = new UcatCallStore(db, actor);
  const provider = new DailyInterviewProvider(apiKey);
  await new UcatCallRoomService(store, provider).ensure(sessionId, actor);
  return new UcatCallTicketService(store, provider).issue(sessionId, actor);
}

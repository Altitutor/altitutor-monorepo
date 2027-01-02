import type { SupabaseClient } from "@supabase/supabase-js";
import { UcatCallCleanupDatabase, UcatCallStore } from "../server/media-store";

it("DEV-598 binds private room access to the signed-in actor and maps cleanup leases", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "ucat_live_call_ready") return { data: { id: "room-1", name: "ucat-a5980000-0000-4000-8000-000000000020", url: "https://fixture.daily.co/room", expiresAt: "2026-12-15T12:00:00Z" }, error: null };
    if (name === "ucat_live_call_claim_cleanup") return { data: [{ candidate_id: "room-1", room_name: "ucat-a5980000-0000-4000-8000-000000000020", lease_token: "lease-1" }], error: null };
    return { data: null, error: null };
  } } as unknown as SupabaseClient;
  const actor = { userId: "10000000-0000-0000-0000-000000000001", role: "student" as const };
  const session = "50000000-0000-0000-0000-000000000005";
  const store = new UcatCallStore(db, actor);
  expect(await store.authorize(session, { ...actor, userId: "10000000-0000-0000-0000-000000000002" })).toBe(false);
  expect(calls).toHaveLength(0);
  await store.readyRoom(session);
  expect(calls[0]).toEqual({ name: "ucat_live_call_ready", args: { p_actor_user_id: actor.userId, p_session_id: session, p_role: "student" } });
  const cleanup = new UcatCallCleanupDatabase(db);
  expect(await cleanup.claim(20)).toEqual([{ candidateId: "room-1", roomName: "ucat-a5980000-0000-4000-8000-000000000020", leaseToken: "lease-1" }]);
  await cleanup.complete("room-1", "lease-1");
  expect(calls.at(-1)).toEqual({ name: "ucat_live_call_complete_cleanup", args: { p_room_id: "room-1", p_lease_token: "lease-1" } });
});

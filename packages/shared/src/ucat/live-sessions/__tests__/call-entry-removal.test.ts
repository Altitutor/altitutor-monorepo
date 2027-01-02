import type { SupabaseClient } from "@supabase/supabase-js";
import { issueUcatCallTicket } from "../server/call-entry";

it("DEV-598 keeps the existing room when a student is removed and denies a fresh ticket", async () => {
  const sessionId = "50000000-0000-0000-0000-000000000005";
  const actor = { userId: "10000000-0000-0000-0000-000000000001", role: "student" as const };
  const room = { id: "a5980000-0000-4000-8000-000000000020", name: "ucat-workshop", url: "https://fixture.daily.co/ucat-workshop", expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  let assigned = true;
  const rpc = jest.fn(async (name: string, args: { p_role?: string }) => {
    if (name === "ucat_live_media_actor") return { data: null, error: assigned || args.p_role === "tutor" ? null : { code: "42501" } };
    if (name === "ucat_live_call_ready") return { data: room, error: null };
    if (name === "ucat_live_call_identity") return { data: args.p_role === "tutor" ? "a5980000-0000-4000-8000-000000000031" : "a5980000-0000-4000-8000-000000000030", error: null };
    throw new Error(`Unexpected RPC ${name}`);
  });
  const originalFetch = global.fetch;
  const requests: Array<{ url: string; properties: Record<string, unknown> }> = [];
  global.fetch = jest.fn(async (input, init) => {
    const body = JSON.parse(String(init?.body)) as { properties: Record<string, unknown> };
    requests.push({ url: String(input), properties: body.properties });
    return new Response(JSON.stringify({ token: "fixture-token" }), { status: 200 });
  });
  try {
    const db = { rpc } as unknown as SupabaseClient;
    const ticket = await issueUcatCallTicket(db, "fixture-key", sessionId, actor);
    expect(ticket.url).toBe(room.url);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://api.daily.co/v1/meeting-tokens");
    expect(requests[0].properties.room_name).toBe("ucat-workshop");
    expect(requests[0].properties.eject_at_token_exp).not.toBe(true);
    assigned = false;
    await expect(issueUcatCallTicket(db, "fixture-key", sessionId, actor)).rejects.toThrow("Call access denied");
    expect(requests).toHaveLength(1);
    const tutor = { userId: "20000000-0000-0000-0000-000000000001", role: "tutor" as const };
    const tutorTicket = await issueUcatCallTicket(db, "fixture-key", sessionId, tutor);
    expect(tutorTicket.url).toBe(room.url);
    expect(requests).toHaveLength(2);
    expect(requests[1].properties.room_name).toBe("ucat-workshop");
    expect(requests[1].properties.user_id).toBe("a5980000-0000-4000-8000-000000000031");
    expect(requests[1].properties.eject_at_token_exp).not.toBe(true);
  } finally {
    global.fetch = originalFetch;
  }
});

import { UcatDailyAdmission } from "../server/daily-admission";

it("DEV-598 keeps UCAT admission room-scoped without overriding the room deadline", async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(String(input).endsWith("/rooms") ? { url: "https://fixture.daily.co/ucat-workshop" } : { token: "fixture-token" }), { status: 200 });
  };
  const provider = new UcatDailyAdmission("fixture-key", fetcher);
  await provider.createRoom("ucat-workshop", 1797336000, 20);
  await provider.token("ucat-workshop", "a5980000-0000-4000-8000-000000000030", "Student", 1797321660, { canSend: true, canReceive: true });
  expect(requests[0]).toEqual({ url: "https://api.daily.co/v1/rooms", body: { name: "ucat-workshop", privacy: "private", properties: {
    exp: 1797336000, eject_at_room_exp: true, max_participants: 20, enforce_unique_user_ids: true,
    enable_chat: false, enable_screenshare: true, enable_knocking: false, sfu_switchover: 0.5,
    permissions: { canSend: false, canReceive: { base: false }, canAdmin: false },
  } } });
  expect(requests[1]).toEqual({ url: "https://api.daily.co/v1/meeting-tokens", body: { properties: {
    room_name: "ucat-workshop", user_id: "a5980000-0000-4000-8000-000000000030", user_name: "Student", is_owner: false,
    exp: 1797321660, enable_recording_ui: false,
    permissions: { canSend: ["audio", "video"], canReceive: { base: { audio: true, video: true, screenVideo: false, screenAudio: false, customVideo: { "*": false }, customAudio: { "*": false } } }, canAdmin: false },
  } } });
});

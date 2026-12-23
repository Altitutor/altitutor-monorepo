import { UcatCallTicketService, type UcatCallRoom, type UcatCallTicketStore } from "../server/media-ticket";

describe("DEV-598 local live-call ticket policy", () => {
  const actor = { userId: "10000000-0000-0000-0000-000000000001", role: "student" as const };
  const sessionId = "50000000-0000-0000-0000-000000000005";
  const now = Date.parse("2026-12-15T08:00:00Z");
  let present: boolean;
  let room: UcatCallRoom | null;
  let store: UcatCallTicketStore;
  let token: jest.Mock;
  beforeEach(() => {
    present = true;
    room = { id: "room-1", name: "ucat-room-1", url: "https://fixture.daily.co/ucat-room-1", expiresAt: "2026-12-15T09:00:00Z" };
    store = { authorize: async () => present, identity: async () => "a5980000-0000-4000-8000-000000000030", readyRoom: async () => room };
    token = jest.fn(async () => "fixture-token");
  });
  it("issues a short-lived private ticket only while the student remains present in the same room", async () => {
    const ticket = await new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor);
    expect(ticket).toEqual({ url: "https://fixture.daily.co/ucat-room-1", token: "fixture-token", expiresAt: "2026-12-15T08:01:00.000Z" });
    expect(token).toHaveBeenCalledWith("ucat-room-1", "a5980000-0000-4000-8000-000000000030", "Student", 1797321660, { canSend: true, canReceive: true });
  });
  it("does not mint a token for an actor outside the session", async () => {
    present = false;
    await expect(new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor)).rejects.toThrow("Call access denied");
    expect(token).not.toHaveBeenCalled();
  });
  it("does not mint a token after the session room has ended", async () => {
    room = null;
    await expect(new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor)).rejects.toThrow("Session call unavailable");
    expect(token).not.toHaveBeenCalled();
  });
  it("rejects an untrusted call URL before minting a token", async () => {
    room = { ...room!, url: "https://classroom.example.org/meeting" };
    await expect(new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor)).rejects.toThrow("Invalid call room");
    expect(token).not.toHaveBeenCalled();
  });
  it("withholds a token if roster access is removed during issuance", async () => {
    token.mockImplementationOnce(async () => { present = false; return "fixture-token"; });
    await expect(new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor)).rejects.toThrow("Call access changed");
  });
  it("withholds the old identity if a student is removed and re-added during issuance", async () => {
    let identity = "a5980000-0000-4000-8000-000000000030";
    store.identity = async () => identity;
    token.mockImplementationOnce(async () => { identity = "a5980000-0000-4000-8000-000000000031"; return "fixture-token"; });
    await expect(new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor)).rejects.toThrow("Call access changed");
  });
  it("withholds a token if End removes the room during issuance", async () => {
    token.mockImplementationOnce(async () => { room = null; return "fixture-token"; });
    await expect(new UcatCallTicketService(store, { token }, () => now).issue(sessionId, actor)).rejects.toThrow("Call access changed");
  });
});

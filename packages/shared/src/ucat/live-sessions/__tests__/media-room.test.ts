import { UcatCallRoomService, type UcatCallRoomStore } from "../server/media-room";
import type { UcatCallRoom } from "../server/media-ticket";

describe("DEV-598 local session call room provisioning", () => {
  const actor = { userId: "00000000-0000-0000-0000-000000000010", role: "tutor" as const };
  const sessionId = "50000000-0000-0000-0000-000000000005";
  const id = "a5980000-0000-4000-8000-000000000020";
  const now = Date.parse("2026-12-15T08:00:00Z");
  let room: UcatCallRoom | null;
  let allowed: boolean;
  let store: UcatCallRoomStore;
  let reserved: string[];
  let cleanup: string[];
  let created: string[];
  const createRoom = jest.fn(async (name: string) => {
    if (!reserved.includes(name)) throw new Error("Room was not reserved");
    return `https://fixture.daily.co/${name}`;
  });
  const closeRoom = jest.fn(async () => undefined);
  beforeEach(() => {
    room = null; allowed = true; reserved = []; cleanup = []; created = []; jest.clearAllMocks();
    store = { authorize: async () => allowed, readyRoom: async () => room, reserve: async (_session, _actor, candidate) => { reserved.push(candidate.name); }, requestCleanup: async (candidateId) => { cleanup.push(candidateId); }, markCreated: async (candidateId) => { created.push(candidateId); }, publish: async (_session, candidate) => { if (!created.includes(candidate.id)) throw new Error("Room was not confirmed"); room ??= candidate; return room; } };
  });
  it("publishes one private room for an assigned present tutor", async () => {
    const service = new UcatCallRoomService(store, { createRoom, closeRoom }, () => id, () => now);
    const saved = await service.ensure(sessionId, actor);
    expect(saved).toEqual({ id, name: `ucat-${id}`, url: `https://fixture.daily.co/ucat-${id}`, expiresAt: "2026-12-15T12:00:00.000Z" });
    expect(reserved).toEqual([`ucat-${id}`]);
    expect(created).toEqual([id]);
    expect(await service.ensure(sessionId, actor)).toEqual(saved);
    expect(createRoom).toHaveBeenCalledTimes(1);
  });
  it("does not create a provider room for an unassigned tutor", async () => {
    allowed = false;
    await expect(new UcatCallRoomService(store, { createRoom, closeRoom }, () => id, () => now).ensure(sessionId, actor)).rejects.toThrow("Call access denied");
    expect(createRoom).not.toHaveBeenCalled();
  });
  it("retires the unissued loser when another request published first", async () => {
    const winner = { id: "a5980000-0000-4000-8000-000000000021", name: "ucat-a5980000-0000-4000-8000-000000000021", url: "https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000021", expiresAt: "2026-12-15T12:00:00.000Z" };
    store.publish = async () => winner;
    expect(await new UcatCallRoomService(store, { createRoom, closeRoom }, () => id, () => now).ensure(sessionId, actor)).toEqual(winner);
    expect(closeRoom).toHaveBeenCalledWith(`ucat-${id}`);
  });
  it("records cleanup when provider creation fails with an unknown outcome", async () => {
    createRoom.mockRejectedValueOnce(new Error("Provider response unavailable"));
    await expect(new UcatCallRoomService(store, { createRoom, closeRoom }, () => id, () => now).ensure(sessionId, actor)).rejects.toThrow("Provider response unavailable");
    expect(cleanup).toEqual([id]);
    expect(closeRoom).not.toHaveBeenCalled();
  });
  it("does not delete a room when publication has an unknown outcome", async () => {
    store.publish = async () => { throw new Error("Database response unavailable"); };
    await expect(new UcatCallRoomService(store, { createRoom, closeRoom }, () => id, () => now).ensure(sessionId, actor)).rejects.toThrow("Database response unavailable");
    expect(reserved).toEqual([`ucat-${id}`]);
    expect(closeRoom).not.toHaveBeenCalled();
  });
});

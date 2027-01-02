import { cleanupUcatCallRooms, ejectRemovedUcatCallParticipants, type UcatCallCleanupStore, type UcatCallEjectionStore } from "../server/media-cleanup";

describe("DEV-598 local call-room cleanup", () => {
  it("records successful deletion and retains a failed candidate for a later lease", async () => {
    const claims = [
      { candidateId: "a5980000-0000-4000-8000-000000000020", roomName: "ucat-a5980000-0000-4000-8000-000000000020", leaseToken: "first-lease" },
      { candidateId: "a5980000-0000-4000-8000-000000000021", roomName: "ucat-a5980000-0000-4000-8000-000000000021", leaseToken: "second-lease" },
    ];
    const recorded: string[] = [];
    const store: UcatCallCleanupStore = { claim: async () => claims, complete: async (id, lease) => { recorded.push(`${id}:${lease}`); } };
    const closeRoom = jest.fn(async (name: string) => { if (name.endsWith("21")) throw new Error("Provider unavailable"); });
    const result = await cleanupUcatCallRooms(store, { closeRoom });
    expect(result).toEqual({ claimed: 2, processed: 1, failures: [claims[1].candidateId] });
    expect(recorded).toEqual([`${claims[0].candidateId}:first-lease`]);
  });
  it("bans the revoked provider identity and retains failed ejections for retry", async () => {
    const claims = [{ identityId: "a5980000-0000-4000-8000-000000000030", roomName: "ucat-a5980000-0000-4000-8000-000000000020", leaseToken: "first-lease" }, { identityId: "a5980000-0000-4000-8000-000000000031", roomName: "ucat-a5980000-0000-4000-8000-000000000020", leaseToken: "second-lease" }];
    const completed: string[] = [];
    const store: UcatCallEjectionStore = { claim: async () => claims, complete: async (id) => { completed.push(id); } };
    const ejectUser = jest.fn(async (_room: string, id: string) => { if (id.endsWith("31")) throw new Error("Provider unavailable"); });
    const result = await ejectRemovedUcatCallParticipants(store, { ejectUser });
    expect(ejectUser).toHaveBeenCalledWith(claims[0].roomName, claims[0].identityId);
    expect(result).toEqual({ claimed: 2, processed: 1, failures: [claims[1].identityId] });
    expect(completed).toEqual([claims[0].identityId]);
  });
});

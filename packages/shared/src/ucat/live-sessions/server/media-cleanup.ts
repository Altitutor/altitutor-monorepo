import type { DailyInterviewProvider } from "../../../interviews/server/daily";

export type UcatCallCleanupClaim = { candidateId: string; roomName: string; leaseToken: string };
export interface UcatCallCleanupStore {
  claim(limit: number): Promise<UcatCallCleanupClaim[]>;
  complete(candidateId: string, leaseToken: string): Promise<void>;
}
export type UcatCallEjectionClaim = { identityId: string; roomName: string | null; leaseToken: string };
export interface UcatCallEjectionStore {
  claim(limit: number): Promise<UcatCallEjectionClaim[]>;
  complete(identityId: string, leaseToken: string): Promise<void>;
}

export async function cleanupUcatCallRooms(store: UcatCallCleanupStore, provider: Pick<DailyInterviewProvider, "closeRoom">, limit = 20) {
  const claims = await store.claim(limit);
  const results = await Promise.all(claims.map(async (claim) => {
    try {
      await provider.closeRoom(claim.roomName);
      await store.complete(claim.candidateId, claim.leaseToken);
      return null;
    } catch {
      return claim.candidateId;
    }
  }));
  const failures = results.filter((id): id is string => id !== null);
  return { claimed: claims.length, processed: claims.length - failures.length, failures };
}

export async function ejectRemovedUcatCallParticipants(store: UcatCallEjectionStore, provider: Pick<DailyInterviewProvider, "ejectUser">, limit = 20) {
  const claims = await store.claim(limit);
  const results = await Promise.all(claims.map(async (claim) => {
    try {
      if (claim.roomName) await provider.ejectUser(claim.roomName, claim.identityId);
      await store.complete(claim.identityId, claim.leaseToken);
      return null;
    } catch {
      return claim.identityId;
    }
  }));
  const failures = results.filter((id): id is string => id !== null);
  return { claimed: claims.length, processed: claims.length - failures.length, failures };
}

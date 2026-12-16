import type { SupabaseClient } from "@supabase/supabase-js";
import type { UcatCallCleanupClaim, UcatCallCleanupStore, UcatCallEjectionClaim, UcatCallEjectionStore } from "./media-cleanup";
import type { UcatCallRoomStore } from "./media-room";
import type { UcatCallRoom, UcatCallTicketStore } from "./media-ticket";

type Actor = { userId: string; role: "tutor" | "student" };
function room(value: unknown): UcatCallRoom {
  if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string" || !("name" in value) || typeof value.name !== "string" || !("url" in value) || typeof value.url !== "string" || !("expiresAt" in value) || typeof value.expiresAt !== "string") throw new Error("Invalid call room response");
  return { id: value.id, name: value.name, url: value.url, expiresAt: value.expiresAt };
}

export class UcatCallStore implements UcatCallRoomStore, UcatCallTicketStore {
  constructor(private readonly db: SupabaseClient, private readonly actor: Actor) {}
  async authorize(sessionId: string, actor: Actor) {
    if (actor.userId !== this.actor.userId || actor.role !== this.actor.role) return false;
    const { error } = await this.db.rpc("ucat_live_media_actor", { p_actor_user_id: actor.userId, p_session_id: sessionId, p_role: actor.role });
    if (error?.code === "42501" || error?.code === "PT409") return false;
    if (error) throw new Error("Could not authorize session call");
    return true;
  }
  async identity(sessionId: string, actor: Actor, roomId: string) {
    if (actor.userId !== this.actor.userId || actor.role !== this.actor.role) throw new Error("Call access denied");
    const { data, error } = await this.db.rpc("ucat_live_call_identity", { p_actor_user_id: actor.userId, p_session_id: sessionId, p_role: actor.role, p_room_id: roomId });
    if (error || typeof data !== "string") throw new Error("Could not authorize session call");
    return data;
  }
  async readyRoom(sessionId: string) {
    const { data, error } = await this.db.rpc("ucat_live_call_ready", { p_actor_user_id: this.actor.userId, p_session_id: sessionId, p_role: this.actor.role });
    if (error) throw new Error("Could not read session call");
    return data === null ? null : room(data);
  }
  async reserve(sessionId: string, actor: Actor, candidate: { id: string; name: string; expiresAt: string }) {
    if (actor.userId !== this.actor.userId || actor.role !== this.actor.role) throw new Error("Call access denied");
    const { error } = await this.db.rpc("ucat_live_call_reserve", { p_actor_user_id: actor.userId, p_session_id: sessionId, p_role: actor.role, p_room_id: candidate.id, p_name: candidate.name, p_expires_at: candidate.expiresAt });
    if (error) throw new Error("Could not reserve session call");
  }
  async requestCleanup(id: string) {
    const { error } = await this.db.rpc("ucat_live_call_request_cleanup", { p_room_id: id });
    if (error) throw new Error("Could not record call cleanup");
  }
  async markCreated(id: string) {
    const { error } = await this.db.rpc("ucat_live_call_mark_created", { p_room_id: id });
    if (error) throw new Error("Could not record call creation");
  }
  async publish(sessionId: string, candidate: UcatCallRoom) {
    const { data, error } = await this.db.rpc("ucat_live_call_publish", { p_session_id: sessionId, p_room_id: candidate.id, p_name: candidate.name, p_url: candidate.url, p_expires_at: candidate.expiresAt });
    if (error) throw new Error("Could not publish session call");
    return room(data);
  }
}

export class UcatCallEjectionDatabase implements UcatCallEjectionStore {
  constructor(private readonly db: SupabaseClient) {}
  async claim(limit: number): Promise<UcatCallEjectionClaim[]> {
    const { data, error } = await this.db.rpc("ucat_live_call_claim_ejections", { p_limit: limit });
    if (error || !Array.isArray(data)) throw new Error("Could not claim call ejections");
    return data.map((value: unknown) => {
      if (!value || typeof value !== "object" || !("identity_id" in value) || typeof value.identity_id !== "string" || !("room_name" in value) || (value.room_name !== null && typeof value.room_name !== "string") || !("lease_token" in value) || typeof value.lease_token !== "string") throw new Error("Invalid call ejection response");
      return { identityId: value.identity_id, roomName: value.room_name, leaseToken: value.lease_token };
    });
  }
  async complete(identityId: string, leaseToken: string) {
    const { error } = await this.db.rpc("ucat_live_call_complete_ejection", { p_identity_id: identityId, p_lease_token: leaseToken });
    if (error) throw new Error("Could not complete call ejection");
  }
}

export class UcatCallCleanupDatabase implements UcatCallCleanupStore {
  constructor(private readonly db: SupabaseClient) {}
  async claim(limit: number): Promise<UcatCallCleanupClaim[]> {
    const { data, error } = await this.db.rpc("ucat_live_call_claim_cleanup", { p_limit: limit });
    if (error || !Array.isArray(data)) throw new Error("Could not claim call cleanup");
    return data.map((value: unknown) => {
      if (!value || typeof value !== "object" || !("candidate_id" in value) || typeof value.candidate_id !== "string" || !("room_name" in value) || typeof value.room_name !== "string" || !("lease_token" in value) || typeof value.lease_token !== "string") throw new Error("Invalid call cleanup response");
      return { candidateId: value.candidate_id, roomName: value.room_name, leaseToken: value.lease_token };
    });
  }
  async complete(candidateId: string, leaseToken: string) {
    const { error } = await this.db.rpc("ucat_live_call_complete_cleanup", { p_room_id: candidateId, p_lease_token: leaseToken });
    if (error) throw new Error("Could not complete call cleanup");
  }
}

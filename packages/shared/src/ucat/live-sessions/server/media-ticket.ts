import type { DailyInterviewProvider } from "../../../interviews/server/daily";

type Actor = { userId: string; role: "tutor" | "student" };
export type UcatCallRoom = { id: string; name: string; url: string; expiresAt: string };
export interface UcatCallTicketStore {
  authorize(sessionId: string, actor: Actor): Promise<boolean>;
  identity(sessionId: string, actor: Actor, roomId: string): Promise<string>;
  readyRoom(sessionId: string): Promise<UcatCallRoom | null>;
}

export class UcatCallTicketService {
  constructor(
    private readonly store: UcatCallTicketStore,
    private readonly provider: Pick<DailyInterviewProvider, "token">,
    private readonly now: () => number = Date.now,
  ) {}

  async issue(sessionId: string, actor: Actor) {
    if (!await this.store.authorize(sessionId, actor)) throw new Error("Call access denied");
    const room = await this.store.readyRoom(sessionId);
    if (!room) throw new Error("Session call unavailable");
    const url = new URL(room.url);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".daily.co")) throw new Error("Invalid call room");
    const expires = Math.min(Math.floor(this.now() / 1000) + 60, Math.floor(Date.parse(room.expiresAt) / 1000));
    if (!Number.isFinite(expires) || expires <= Math.floor(this.now() / 1000)) throw new Error("Session call unavailable");
    const identity = await this.store.identity(sessionId, actor, room.id);
    const token = await this.provider.token(room.name, identity, actor.role === "tutor" ? "Tutor" : "Student", expires, { canSend: true, canReceive: true });
    const [allowed, current] = await Promise.all([this.store.authorize(sessionId, actor), this.store.readyRoom(sessionId)]);
    if (!allowed || !current || current.id !== room.id || current.name !== room.name || current.url !== room.url || !(Date.parse(current.expiresAt) >= expires * 1000) || Math.floor(this.now() / 1000) >= expires) throw new Error("Call access changed");
    if (await this.store.identity(sessionId, actor, room.id) !== identity) throw new Error("Call access changed");
    return { url: room.url, token, expiresAt: new Date(expires * 1000).toISOString() };
  }
}

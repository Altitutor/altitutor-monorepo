import type { DailyInterviewProvider } from "../../../interviews/server/daily";
import type { UcatCallRoom } from "./media-ticket";

type Actor = { userId: string; role: "tutor" | "student" };
export interface UcatCallRoomStore {
  authorize(sessionId: string, actor: Actor): Promise<boolean>;
  readyRoom(sessionId: string): Promise<UcatCallRoom | null>;
  reserve(sessionId: string, actor: Actor, candidate: { id: string; name: string; expiresAt: string }): Promise<void>;
  requestCleanup(id: string): Promise<void>;
  markCreated(id: string): Promise<void>;
  publish(sessionId: string, candidate: UcatCallRoom): Promise<UcatCallRoom>;
}

export class UcatCallRoomService {
  constructor(
    private readonly store: UcatCallRoomStore,
    private readonly provider: Pick<DailyInterviewProvider, "createRoom" | "closeRoom">,
    private readonly newId: () => string = () => crypto.randomUUID(),
    private readonly now: () => number = Date.now,
  ) {}

  async ensure(sessionId: string, actor: Actor): Promise<UcatCallRoom> {
    if (!await this.store.authorize(sessionId, actor)) throw new Error("Call access denied");
    const current = await this.store.readyRoom(sessionId);
    if (current) {
      if (!await this.store.authorize(sessionId, actor)) throw new Error("Call access changed");
      if (!(Date.parse(current.expiresAt) > this.now())) throw new Error("Session call unavailable");
      return current;
    }
    const id = this.newId();
    const name = `ucat-${id}`;
    const expires = Math.floor(this.now() / 1000) + 4 * 60 * 60;
    const expiresAt = new Date(expires * 1000).toISOString();
    await this.store.reserve(sessionId, actor, { id, name, expiresAt });
    let url: string;
    try { url = await this.provider.createRoom(name, expires, 200); }
    catch (error) { await this.store.requestCleanup(id); throw error; }
    await this.store.markCreated(id);
    const candidate = { id, name, url, expiresAt };
    const published = await this.store.publish(sessionId, candidate);
    if (published.id !== candidate.id) await this.provider.closeRoom(candidate.name);
    if (!await this.store.authorize(sessionId, actor)) throw new Error("Call access changed");
    if (!(Date.parse(published.expiresAt) > this.now())) throw new Error("Session call unavailable");
    return published;
  }
}

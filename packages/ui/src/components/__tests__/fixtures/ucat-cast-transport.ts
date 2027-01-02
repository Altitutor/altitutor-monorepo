import { drawUcatCast, type UcatCastInk, type UcatCastQuestion } from "../../ucat-cast-canvas";

type CastRevision = { generation: number; castRevision: number; blockId: string; presenter: string };
type Audience = { generation: number; receive: (pixels: string | null) => void };

export class FixtureCastTransport {
  private revision: CastRevision | null = null;
  private audience = new Map<string, Audience>();
  private currentFrame: string | null = null;
  private eligible = new Set<string>();

  start(revision: CastRevision, eligibleConnections: readonly string[]) {
    this.clearAudience();
    this.eligible = new Set(eligibleConnections);
    this.revision = { ...revision };
  }

  join(connection: string, generation: number, receive: (pixels: string | null) => void) {
    if (!this.eligible.has(connection) || !this.revision || generation !== this.revision.generation) return false;
    this.audience.set(connection, { generation, receive });
    if (this.currentFrame) receive(this.currentFrame);
    return true;
  }

  remove(connection: string) {
    const viewer = this.audience.get(connection);
    this.audience.delete(connection);
    this.eligible.delete(connection);
    viewer?.receive(null);
  }

  publish(revision: CastRevision, canvas: HTMLCanvasElement, question: UcatCastQuestion, ink: readonly UcatCastInk[]) {
    const current = this.revision;
    if (!current || current.generation !== revision.generation || current.castRevision !== revision.castRevision || current.blockId !== revision.blockId || current.presenter !== revision.presenter) return false;
    let frame: string;
    try {
      drawUcatCast(canvas, question, ink);
      frame = canvas.toDataURL("image/png");
    } catch {
      this.currentFrame = null;
      for (const viewer of this.audience.values()) viewer.receive(null);
      return false;
    }
    this.currentFrame = frame;
    for (const viewer of this.audience.values()) {
      if (viewer.generation === current.generation) viewer.receive(frame);
    }
    return true;
  }

  stop() { this.revision = null; this.eligible.clear(); this.clearAudience(); }

  private clearAudience() {
    this.currentFrame = null;
    const audience = [...this.audience.values()];
    this.audience.clear();
    for (const viewer of audience) viewer.receive(null);
  }
}

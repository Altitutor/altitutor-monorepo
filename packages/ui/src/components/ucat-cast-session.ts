import { UcatCastMedia } from "./ucat-cast-media";

type ProjectionReader<T> = (signal: AbortSignal) => Promise<T>;
type ProjectionRenderer<T> = (canvas: HTMLCanvasElement, projection: T, signal: AbortSignal) => Promise<void>;

type Timer = ReturnType<typeof setInterval>;

export class UcatCastSession<T> {
  private controller: AbortController | null = null;
  private timer: Timer | null = null;
  private checkingGeneration: number | null = null;
  private generation = 0;

  constructor(
    private readonly media: UcatCastMedia,
    private readonly canvas: HTMLCanvasElement,
    private readonly read: ProjectionReader<T>,
    private readonly render: ProjectionRenderer<T>,
    private readonly onStopped: () => void,
  ) {}

  async start() {
    this.stop();
    const generation = ++this.generation;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const projection = await this.readWithDeadline(controller.signal);
      if (controller.signal.aborted || this.generation !== generation) return;
      await this.render(this.canvas, projection, controller.signal);
      if (controller.signal.aborted || this.generation !== generation) return;
      await this.readWithDeadline(controller.signal);
      if (controller.signal.aborted || this.generation !== generation) return;
      this.media.start(this.canvas);
      this.timer = setInterval(() => { void this.refresh(generation, controller); }, 5000);
    } catch (error) {
      if (!controller.signal.aborted && this.generation === generation) this.stop();
      throw error;
    }
  }

  stop() {
    ++this.generation;
    this.controller?.abort();
    this.controller = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.media.stop();
  }

  private async refresh(generation: number, controller: AbortController) {
    if (this.checkingGeneration === generation) return;
    this.checkingGeneration = generation;
    try {
      await this.readWithDeadline(controller.signal);
    } catch {
      if (!controller.signal.aborted && this.generation === generation) {
        this.stop();
        this.onStopped();
      }
    } finally {
      if (this.checkingGeneration === generation) this.checkingGeneration = null;
    }
  }

  private async readWithDeadline(signal: AbortSignal): Promise<T> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.read(signal),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Cast access check timed out")), 10_000); }),
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
}

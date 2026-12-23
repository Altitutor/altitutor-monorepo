type Timer = ReturnType<typeof setInterval>;

export class UcatCastViewer {
  private controller: AbortController | null = null;
  private timer: Timer | null = null;
  private checkingGeneration: number | null = null;
  private generation = 0;
  private attached = false;

  constructor(
    private readonly authorize: (signal: AbortSignal) => Promise<void>,
    private readonly attach: () => void,
    private readonly detach: () => void,
    private readonly onStopped: () => void,
  ) {}

  async start() {
    this.stop();
    const generation = ++this.generation;
    const controller = new AbortController();
    this.controller = controller;
    try {
      await this.authorizeWithDeadline(controller.signal);
      if (controller.signal.aborted || this.generation !== generation) return;
      this.attached = true;
      this.attach();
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
    if (this.attached) {
      this.attached = false;
      this.detach();
    }
  }

  private async refresh(generation: number, controller: AbortController) {
    if (this.checkingGeneration === generation) return;
    this.checkingGeneration = generation;
    try {
      await this.authorizeWithDeadline(controller.signal);
    } catch {
      if (!controller.signal.aborted && this.generation === generation) {
        this.stop();
        this.onStopped();
      }
    } finally {
      if (this.checkingGeneration === generation) this.checkingGeneration = null;
    }
  }

  private async authorizeWithDeadline(signal: AbortSignal): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.authorize(signal),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Cast access check timed out")), 10_000); }),
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
}

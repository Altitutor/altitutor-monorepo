export type UcatCastMediaPublisher = {
  startScreenShare(options: { mediaStream: MediaStream }): void;
  stopScreenShare(): void;
};

export class UcatCastMedia {
  private stream: MediaStream | null = null;

  constructor(private readonly publisher: UcatCastMediaPublisher) {}

  start(canvas: HTMLCanvasElement) {
    this.stop();
    const stream = canvas.captureStream(15);
    if (stream.getVideoTracks().length !== 1 || stream.getAudioTracks().length !== 0) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("Cast canvas did not produce one video track");
    }
    try {
      this.publisher.startScreenShare({ mediaStream: stream });
      this.stream = stream;
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      throw error;
    }
  }

  stop() {
    if (!this.stream) return;
    const stream = this.stream;
    this.stream = null;
    try { this.publisher.stopScreenShare(); }
    finally { stream.getTracks().forEach((track) => track.stop()); }
  }
}

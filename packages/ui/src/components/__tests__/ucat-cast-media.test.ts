import { UcatCastMedia } from "../ucat-cast-media";

it("DEV-598 stops the canvas video when a tutor stops presenting", () => {
  const stopTrack = jest.fn();
  const track = { stop: stopTrack } as unknown as MediaStreamTrack;
  const stream = { getVideoTracks: () => [track], getAudioTracks: () => [], getTracks: () => [track] } as unknown as MediaStream;
  const canvas = { captureStream: jest.fn(() => stream) } as unknown as HTMLCanvasElement;
  const publisher = { startScreenShare: jest.fn(), stopScreenShare: jest.fn() };
  const cast = new UcatCastMedia(publisher);
  cast.start(canvas);
  expect(publisher.startScreenShare).toHaveBeenCalledWith({ mediaStream: stream });
  cast.stop();
  expect(publisher.stopScreenShare).toHaveBeenCalledTimes(1);
  expect(stopTrack).toHaveBeenCalledTimes(1);
});

it("DEV-598 stops a captured track if presentation cannot start", () => {
  const stopTrack = jest.fn();
  const track = { stop: stopTrack } as unknown as MediaStreamTrack;
  const stream = { getVideoTracks: () => [track], getAudioTracks: () => [], getTracks: () => [track] } as unknown as MediaStream;
  const canvas = { captureStream: () => stream } as unknown as HTMLCanvasElement;
  const publisher = { startScreenShare: jest.fn(() => { throw new Error("Presentation denied"); }), stopScreenShare: jest.fn() };
  expect(() => new UcatCastMedia(publisher).start(canvas)).toThrow("Presentation denied");
  expect(stopTrack).toHaveBeenCalledTimes(1);
});

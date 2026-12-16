import { UcatCastMedia } from "../ucat-cast-media";
import { UcatCastSession } from "../ucat-cast-session";

const question = { prompt: "Which conclusion follows?", options: ["Every clinician is trained."] };

function setup(read: (signal: AbortSignal) => Promise<typeof question>) {
  const track = { stop: jest.fn() } as unknown as MediaStreamTrack;
  const stream = { getVideoTracks: () => [track], getAudioTracks: () => [], getTracks: () => [track] } as unknown as MediaStream;
  const canvas = { captureStream: () => stream } as unknown as HTMLCanvasElement;
  const publisher = { startScreenShare: jest.fn(), stopScreenShare: jest.fn() };
  const stopped = jest.fn();
  const render = jest.fn(async () => undefined);
  const session = new UcatCastSession(new UcatCastMedia(publisher), canvas, read, render, stopped);
  return { session, publisher, stopped, track };
}

afterEach(() => jest.useRealTimers());

it("DEV-598 stops a cast after the session access check denies the presenter", async () => {
  jest.useFakeTimers();
  let assigned = true;
  const { session, publisher, stopped, track } = setup(async () => {
    if (!assigned) throw new Error("Not assigned to this session");
    return question;
  });
  await session.start();
  expect(publisher.startScreenShare).toHaveBeenCalledTimes(1);
  assigned = false;
  await jest.advanceTimersByTimeAsync(5000);
  expect(publisher.stopScreenShare).toHaveBeenCalledTimes(1);
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(stopped).toHaveBeenCalledTimes(1);
});

it("DEV-598 stops a cast when its access check cannot complete", async () => {
  jest.useFakeTimers();
  let reads = 0;
  const { session, publisher, stopped } = setup(async () => {
    if (reads++ < 2) return question;
    return new Promise(() => undefined);
  });
  await session.start();
  await jest.advanceTimersByTimeAsync(15_000);
  expect(publisher.stopScreenShare).toHaveBeenCalledTimes(1);
  expect(stopped).toHaveBeenCalledTimes(1);
});

it("DEV-598 rechecks presenter access after preparing the frame", async () => {
  let reads = 0;
  const { session, publisher } = setup(async () => {
    if (reads++ > 0) throw new Error("Not assigned to this session");
    return question;
  });
  await expect(session.start()).rejects.toThrow("Not assigned to this session");
  expect(publisher.startScreenShare).not.toHaveBeenCalled();
});

it("DEV-598 does not start a cast after the tutor has left", async () => {
  let finish: (value: typeof question) => void = () => undefined;
  const { session, publisher } = setup(() => new Promise((resolve) => { finish = resolve; }));
  const starting = session.start();
  session.stop();
  finish(question);
  await starting;
  try { expect(publisher.startScreenShare).not.toHaveBeenCalled(); }
  finally { session.stop(); }
});

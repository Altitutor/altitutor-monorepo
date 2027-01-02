import { UcatCastViewer } from "../ucat-cast-viewer";

afterEach(() => jest.useRealTimers());

it("DEV-598 detaches a viewer after removal", async () => {
  jest.useFakeTimers();
  let assigned = true;
  const attach = jest.fn(); const detach = jest.fn(); const stopped = jest.fn();
  const viewer = new UcatCastViewer(async () => { if (!assigned) throw new Error("Not assigned"); }, attach, detach, stopped);
  await viewer.start();
  expect(attach).toHaveBeenCalledTimes(1);
  assigned = false;
  await jest.advanceTimersByTimeAsync(5000);
  expect(detach).toHaveBeenCalledTimes(1);
  expect(stopped).toHaveBeenCalledTimes(1);
});

it("DEV-598 detaches a viewer when the access check stalls", async () => {
  jest.useFakeTimers();
  let first = true;
  const attach = jest.fn(); const detach = jest.fn(); const stopped = jest.fn();
  const viewer = new UcatCastViewer(async () => { if (first) { first = false; return; } return new Promise(() => undefined); }, attach, detach, stopped);
  await viewer.start();
  await jest.advanceTimersByTimeAsync(15_000);
  expect(detach).toHaveBeenCalledTimes(1);
  expect(stopped).toHaveBeenCalledTimes(1);
});

it("DEV-598 does not attach a viewer after leaving during the access check", async () => {
  let finish: () => void = () => undefined;
  const attach = jest.fn(); const detach = jest.fn(); const stopped = jest.fn();
  const viewer = new UcatCastViewer(() => new Promise((resolve) => { finish = resolve; }), attach, detach, stopped);
  const starting = viewer.start(); viewer.stop(); finish(); await starting;
  try { expect(attach).not.toHaveBeenCalled(); }
  finally { viewer.stop(); }
});

it("DEV-598 detaches a partially attached viewer if mounting fails", async () => {
  const detach = jest.fn();
  const viewer = new UcatCastViewer(async () => undefined, () => { throw new Error("Viewer unavailable"); }, detach, jest.fn());
  await expect(viewer.start()).rejects.toThrow("Viewer unavailable");
  expect(detach).toHaveBeenCalledTimes(1);
});

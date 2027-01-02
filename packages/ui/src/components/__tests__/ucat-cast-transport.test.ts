/** @jest-environment jsdom */
import { FixtureCastTransport } from "./fixtures/ucat-cast-transport";

describe("DEV-598 local audience cast fixture", () => {
  const current = { generation: 1, castRevision: 1, blockId: "question-1", presenter: "tutor-connection" };
  const question = { prompt: "Which conclusion follows?", options: ["Only conclusion I", "Only conclusion II"] };
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    canvas = document.createElement("canvas");
    const context = { fillRect: jest.fn(), fillText: jest.fn(), measureText: (text: string) => ({ width: text.length * 10 }), beginPath: jest.fn(), moveTo: jest.fn(), lineTo: jest.fn(), stroke: jest.fn() };
    jest.spyOn(canvas, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
    jest.spyOn(canvas, "toDataURL").mockReturnValue("data:image/png;base64,fixture");
  });

  it("delivers only current frames to authorized connections and blanks removed viewers", () => {
    const transport = new FixtureCastTransport();
    const authorized = jest.fn(), removed = jest.fn(), unauthorized = jest.fn(), stale = jest.fn(), late = jest.fn();
    transport.start(current, ["authorized", "removed", "late", "stale"]);
    expect(transport.join("authorized", 1, authorized)).toBe(true);
    expect(transport.join("removed", 1, removed)).toBe(true);
    expect(transport.join("unauthorized", 1, unauthorized)).toBe(false);
    expect(transport.join("stale", 0, stale)).toBe(false);
    expect(transport.publish(current, canvas, question, [])).toBe(true);
    expect(authorized).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
    transport.remove("removed");
    expect(transport.join("removed", 1, removed)).toBe(false);
    expect(removed).toHaveBeenLastCalledWith(null);
    expect(transport.publish(current, canvas, question, [])).toBe(true);
    expect(removed).toHaveBeenCalledTimes(2);
    expect(unauthorized).not.toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
    expect(transport.join("late", 1, late)).toBe(true);
    expect(late).toHaveBeenCalledTimes(1);
    expect(late).toHaveBeenCalledWith(authorized.mock.calls[1][0]);
  });

  it("blanks on a new generation or render failure and rejects stale presenter, block and revision", () => {
    const transport = new FixtureCastTransport();
    const viewer = jest.fn();
    transport.start(current, ["authorized", "removed", "late", "stale"]);
    transport.join("authorized", 1, viewer);
    expect(transport.publish(current, canvas, question, [])).toBe(true);
    expect(transport.publish({ ...current, generation: 0 }, canvas, question, [])).toBe(false);
    expect(transport.publish({ ...current, presenter: "other" }, canvas, question, [])).toBe(false);
    expect(transport.publish({ ...current, blockId: "other" }, canvas, question, [])).toBe(false);
    expect(transport.publish({ ...current, castRevision: 0 }, canvas, question, [])).toBe(false);
    jest.spyOn(canvas, "toDataURL").mockImplementation(() => { throw new Error("capture failed"); });
    expect(transport.publish(current, canvas, question, [])).toBe(false);
    expect(viewer).toHaveBeenLastCalledWith(null);
    transport.start({ ...current, generation: 2, castRevision: 2 }, ["old"]);
    expect(viewer).toHaveBeenLastCalledWith(null);
    expect(transport.publish(current, canvas, question, [])).toBe(false);
    expect(transport.join("old", 1, viewer)).toBe(false);
    transport.stop();
  });
});

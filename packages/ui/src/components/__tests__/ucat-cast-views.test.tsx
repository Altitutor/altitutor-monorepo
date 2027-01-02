/** @jest-environment jsdom */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { CastFixtureViews, projectCastQuestion } from "./fixtures/ucat-cast-views";

const source = {
  prompt: "Which conclusion follows?",
  options: ["Only conclusion I", "Only conclusion II"],
  explanation: "Private explanation",
  correctAnswer: "Private answer",
  roster: "Private roster",
  score: "Private score",
};

beforeEach(() => {
  const context = { fillRect: jest.fn(), fillText: jest.fn(), measureText: (text: string) => ({ width: text.length * 10 }), beginPath: jest.fn(), moveTo: jest.fn(), lineTo: jest.fn(), stroke: jest.fn() };
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,fixture");
});
afterEach(() => jest.restoreAllMocks());

it("DEV-598 projects the presented question without private source fields", () => {
  expect(projectCastQuestion(source)).toEqual({ prompt: "Which conclusion follows?", options: ["Only conclusion I", "Only conclusion II"] });
  expect(projectCastQuestion({ prompt: "Question", options: ["Valid", 42] })).toBeNull();
});

it("DEV-598 lets an assigned tutor present a sanitized question to an eligible student", () => {
  const { container } = render(<CastFixtureViews question={source} tutorAssigned studentEligible />);
  fireEvent.click(screen.getByRole("button", { name: "Present question" }));
  expect(screen.getByRole("img", { name: "Tutor cast" }).getAttribute("src")).toMatch(/^data:image\/png/);
  expect(container.textContent).not.toMatch(/Private explanation|Private answer|Private roster|Private score/);
  expect(screen.getByRole("button", { name: "Pen" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Highlighter" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Eraser" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Laser" })).toBeTruthy();
});

it("DEV-598 denies the fixture presenter or viewer when their assignment is absent", () => {
  const { rerender } = render(<CastFixtureViews question={source} tutorAssigned={false} studentEligible />);
  expect((screen.getByRole("button", { name: "Present question" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("img", { name: "Tutor cast" })).toBeNull();
  rerender(<CastFixtureViews question={source} tutorAssigned studentEligible={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Present question" }));
  expect(screen.queryByRole("img", { name: "Tutor cast" })).toBeNull();
});

import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { ExamAttemptConflictDialog } from "@/features/exam-attempts/components/exam-attempt-conflict-dialog";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";

const activeAttempt = {
  kind: "practice",
  attemptId: "practice-1",
  resourceId: "practice-1",
  label: "Practice · Verbal Reasoning",
  resumeHref: "/exam",
} as ActiveExamAttempt;

describe("ExamAttemptConflictDialog", () => {
  it("uses stacked full-width actions on mobile", () => {
    render(
      <ExamAttemptConflictDialog
        open
        active={activeAttempt}
        pendingLabel="this question set"
        isDiscarding={false}
        onDiscardAndContinue={jest.fn()}
        onCancel={jest.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass(
      "w-full",
      "sm:w-auto",
    );
    expect(
      screen.getByRole("button", { name: "Discard & start new" }),
    ).toHaveClass("w-full", "sm:w-auto");
    expect(screen.getByRole("button", { name: "Resume current" })).toHaveClass(
      "w-full",
      "sm:w-auto",
    );
    expect(
      document.querySelector('[data-slot="alert-dialog-content"]'),
    ).toHaveClass("z-[70]");
  });
});

it("locks competing actions and dismissal while discard is pending", () => {
  const cancel = jest.fn();
  render(
    <ExamAttemptConflictDialog
      open
      active={activeAttempt}
      pendingLabel="new practice"
      isDiscarding
      onDiscardAndContinue={jest.fn()}
      onCancel={cancel}
    />,
  );
  for (const name of ["Cancel", "Discarding…", "Resume current"])
    expect(screen.getByRole("button", { name })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
  expect(cancel).not.toHaveBeenCalled();
});
it("shows failure in the existing dialog with an enabled retry", () => {
  const confirm = jest.fn();
  render(
    <ExamAttemptConflictDialog
      open
      active={activeAttempt}
      pendingLabel="new practice"
      isDiscarding={false}
      error="Discard was not confirmed."
      onDiscardAndContinue={confirm}
      onCancel={jest.fn()}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Discard was not confirmed.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(confirm).toHaveBeenCalledTimes(1);
});

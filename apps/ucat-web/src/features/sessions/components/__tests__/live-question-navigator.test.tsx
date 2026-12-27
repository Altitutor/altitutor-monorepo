/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { QuestionItem } from "@/features/question-engine/model/types";
import { LiveQuestionNavigator } from "../live-question-navigator";

jest.mock("@altitutor/ui", () => ({
  SearchableSelect: ({ items, onValueChange, renderItem }: {
    items: { id: string }[];
    onValueChange: (value: { id: string }) => void;
    renderItem: (value: { id: string }) => ReactNode;
  }) => items.map((item) => (
    <button key={item.id} onClick={() => onValueChange(item)}>{renderItem(item)}</button>
  )),
}));

function placementQuestion(id: string, answerScheme: QuestionItem["answerScheme"], optionCount: number): QuestionItem {
  return {
    id,
    answerScheme,
    index: 0,
    questionSetId: "set",
    stemId: "stem",
    sectionName: "Section",
    sectionDisplayColumns: 1,
    stemText: "",
    questionText: "",
    responseType: "drag_and_drop",
    options: Array.from({ length: optionCount }, (_, index) => ({ id: `opt-${index}`, index, text: "" })),
  };
}

it("distinguishes partial placement from a complete response and navigates to the selected question", () => {
  const onNavigate = jest.fn();
  render(<LiveQuestionNavigator
    questions={[
      placementQuestion("partial-binary", "decision_making_binary_placement", 5),
      placementQuestion("complete-most-least", "situational_judgement_most_least", 3),
      placementQuestion("partial-most-least", "situational_judgement_most_least", 3),
    ]}
    currentIndex={0}
    responses={{
      "partial-binary": { kind: "placement", placements: { "opt-0": "yes" } },
      "complete-most-least": { kind: "placement", placements: { "opt-0": "most", "opt-2": "least" } },
      "partial-most-least": { kind: "placement", placements: { "opt-0": "most" } },
    }}
    disabled={false}
    onNavigate={onNavigate}
  />);

  expect(screen.getByRole("button", { name: "Question 1 Incomplete" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Question 3 Incomplete" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Question 2 Answered" }));
  expect(onNavigate).toHaveBeenCalledWith("complete-most-least");
});

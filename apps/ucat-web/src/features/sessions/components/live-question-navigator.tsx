"use client";

import { getAnswerSchemePresentation } from "@altitutor/ucat-response-contract";
import { SearchableSelect } from "@altitutor/ui";
import type { QuestionItem } from "@/features/question-engine/model/types";
import type { Answer } from "./student-live-set";

type Props = {
  questions: QuestionItem[];
  currentIndex: number;
  responses: Record<string, Answer>;
  disabled: boolean;
  onNavigate: (questionId: string) => void;
};

function getResponseStatus(question: QuestionItem, answer: Answer | undefined) {
  const presentation = getAnswerSchemePresentation(question.answerScheme, question.options.map((option) => option.id));
  if (presentation.kind === "single_select") {
    return answer?.kind === "single_select" && answer.selectedOptionId && presentation.optionIds.includes(answer.selectedOptionId)
      ? "Answered"
      : "Unanswered";
  }

  if (answer?.kind !== "placement") return "Unanswered";
  const placements = presentation.targetIds
    .map((id) => answer.placements[id])
    .filter((value) => presentation.tokens.some((token) => token.value === value));
  const placed = presentation.reuse === "once_each" ? new Set(placements).size : placements.length;
  if (placed >= presentation.requiredPlacements) return "Answered";
  return placed === 0 ? "Unanswered" : "Incomplete";
}

export function LiveQuestionNavigator({ questions, currentIndex, responses, disabled, onNavigate }: Props) {
  if (questions.length < 2) return null;

  const items = questions.map((question, index) => ({
    id: question.id,
    label: `Question ${index + 1}`,
    status: getResponseStatus(question, responses[question.id]),
  }));

  return (
    <SearchableSelect
      items={items}
      value={items[currentIndex]}
      getItemId={(item) => item.id}
      getItemLabel={(item) => item.label}
      searchPlaceholder="Find a question"
      ariaLabel="Go to question"
      align="end"
      disabled={disabled}
      forceLight
      triggerClassName="my-0.5 h-7 min-h-0 px-2 py-0 text-sm"
      onValueChange={(item) => {
        if (item && item.id !== items[currentIndex].id) onNavigate(item.id);
      }}
      renderItem={(item) => (
        <span className="flex flex-1 items-center justify-between gap-3">
          {item.label}
          <span className="text-xs text-muted-foreground">{item.status}</span>
        </span>
      )}
    />
  );
}

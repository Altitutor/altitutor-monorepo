import { scoreLiveMarkedAnswers } from "../score-live-set";
import question from "./seeded-live-marking-question.json";

describe("DEV-598 tutor mock progress marks only recorded answers", () => {
  it("keeps an unanswered question unknown and distinguishes correct from incorrect", () => {
    expect(scoreLiveMarkedAnswers([question], {})).toEqual({});
    expect(scoreLiveMarkedAnswers([question], { [question.question_id]: { kind: "single_select", selectedOptionId: null } })).toEqual({});
    expect(scoreLiveMarkedAnswers([question], { [question.question_id]: { kind: "single_select", selectedOptionId: question.options[0].id } })).toEqual({ [question.question_id]: "correct" });
    expect(scoreLiveMarkedAnswers([question], { [question.question_id]: { kind: "single_select", selectedOptionId: question.options[1].id } })).toEqual({ [question.question_id]: "incorrect" });
  });
});

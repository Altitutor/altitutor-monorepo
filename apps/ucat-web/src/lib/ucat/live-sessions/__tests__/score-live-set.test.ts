import { UCAT_SCORING_MODEL } from "@altitutor/ucat-marking";
import { scoreLiveSet } from "../score-live-set";
import question from "./seeded-live-marking-question.json";

describe("DEV-598 live set scoring with the seeded UCAT question catalog", () => {
  it("uses the seeded answer key for a correct, incorrect and unanswered live response", () => {
    const correct = { kind: "single_select", selectedOptionId: question.options[0].id };
    const incorrect = { kind: "single_select", selectedOptionId: question.options[1].id };
    expect(scoreLiveSet([question], { [question.question_id]: correct })).toEqual({
      score: 1, total: 1, correctCount: 1, scaledScore: 900, scoringModelVersion: UCAT_SCORING_MODEL.version, questionScores: { [question.question_id]: 1 },
    });
    expect(scoreLiveSet([question], { [question.question_id]: incorrect })).toEqual({
      score: 0, total: 1, correctCount: 0, scaledScore: 300, scoringModelVersion: UCAT_SCORING_MODEL.version, questionScores: { [question.question_id]: 0 },
    });
    expect(scoreLiveSet([question], {})).toEqual({
      score: 0, total: 1, correctCount: 0, scaledScore: 300, scoringModelVersion: UCAT_SCORING_MODEL.version, questionScores: { [question.question_id]: 0 },
    });
  });

  it("rejects responses to a question outside the live set", () => {
    expect(() => scoreLiveSet([question], { [question.options[0].id]: { kind: "single_select", selectedOptionId: question.options[0].id } })).toThrow("Live set marking data does not match its questions");
  });
});

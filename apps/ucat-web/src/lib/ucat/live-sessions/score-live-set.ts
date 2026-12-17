import { z } from "zod";
import { computeRawScore, estimateUcatSectionScore, resolveSingleUcatScoringSection, UCAT_SCORING_MODEL, type ScoringQuestion } from "@altitutor/ucat-marking";
import type { CandidateResponse } from "@altitutor/ucat-response-contract";
import { responseDefinitionForQuestion } from "@/features/question-engine/lib/response-state";

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const markingQuestion = z.object({
  question_id: id,
  response_type: z.enum(["multiple_choice", "drag_and_drop"]),
  answer_scheme: z.enum(["single_choice", "situational_judgement_rating", "decision_making_binary_placement", "situational_judgement_most_least"]),
  section_name: z.string(),
  options: z.array(z.object({ id, index: z.number().int(), answer_key_value: z.enum(["correct", "yes", "no", "most", "least"]).nullable() })),
});
const response = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("single_select"), selectedOptionId: id.nullable() }).strict(),
  z.object({ kind: z.literal("placement"), placements: z.record(id, z.enum(["yes", "no", "most", "least"])) }).strict(),
]);

function evaluateLiveSet(markingSnapshot: unknown, savedResponses: unknown) {
  const snapshot = z.array(markingQuestion).min(1).parse(markingSnapshot);
  const responses = z.record(id, response).parse(savedResponses);
  const questions: ScoringQuestion[] = snapshot.map((question) => ({
    sectionName: question.section_name,
    definition: responseDefinitionForQuestion({
      id: question.question_id,
      responseType: question.response_type,
      answerScheme: question.answer_scheme,
      options: question.options.map((option) => ({ id: option.id, index: option.index, text: "", answerKeyValue: option.answer_key_value })),
    }),
  }));
  const knownQuestions = new Set(questions.map((question) => question.definition.questionId));
  if (knownQuestions.size !== questions.length || Object.keys(responses).some((id) => !knownQuestions.has(id))) {
    throw new Error("Live set marking data does not match its questions");
  }
  const result = computeRawScore({ questions, responses: new Map<string, CandidateResponse>(Object.entries(responses)) });
  return { questions, responses, result };
}

export function scoreLiveMarkedAnswers(markingSnapshot: unknown, savedResponses: unknown) {
  const { responses, result } = evaluateLiveSet(markingSnapshot, savedResponses);
  return Object.fromEntries([...result.reviews].filter(([id, review]) => id in responses && review.outcome !== "unanswered").map(([id, review]) => [id, review.outcome]));
}

export function scoreLiveSet(markingSnapshot: unknown, savedResponses: unknown) {
  const { questions, result } = evaluateLiveSet(markingSnapshot, savedResponses);
  const section = resolveSingleUcatScoringSection(questions.map((question) => question.sectionName));
  const scaledScore = section && result.maximumRawScore > 0 ? estimateUcatSectionScore({ section, rawScore: result.totalRawScore, maxRawScore: result.maximumRawScore }).scaledScore : null;
  return { score: result.totalRawScore, total: result.maximumRawScore, correctCount: [...result.reviews.values()].filter((review) => review.outcome === "correct").length, scaledScore, scoringModelVersion: scaledScore === null ? null : UCAT_SCORING_MODEL.version, questionScores: Object.fromEntries(result.questionScores) };
}

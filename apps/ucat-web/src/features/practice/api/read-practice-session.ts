import type { QuestionStemWithQuestions } from "@/features/question-engine/model/types";
import type { PracticeReviewTiming } from "@/features/practice/lib/session-storage";
import type { PracticeSelectionInput } from "@/features/practice/model/types";
import {
  assertPracticeSessionActive,
  PRACTICE_SESSION_NOT_FOUND_CODE,
  PracticeSessionEndedError,
} from "@/lib/ucat/practice-sessions/practice-session-ended";

const READ_TIMEOUT_MS = 3_000;

export type PracticeSessionDetail = {
  id: string;
  completedAt: string | null;
  stemsSnapshot?: QuestionStemWithQuestions[] | null;
  filtersSnapshot?: (PracticeSelectionInput & { reviewTiming?: PracticeReviewTiming }) | null;
  startedAt?: string | null;
  unlimited?: boolean;
};

export async function readPracticeSession(sessionId: string, accountId: string): Promise<PracticeSessionDetail> {
  const response = await fetch(`/api/ucat/practice-sessions/${sessionId}`, {
    cache: "no-store",
    headers: { "x-ucat-practice-account": accountId },
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  if (response.status === 404) {
    const body = (await response.json().catch(() => null)) as { code?: string } | null;
    if (body?.code === PRACTICE_SESSION_NOT_FOUND_CODE) throw new PracticeSessionEndedError("missing");
  }
  await assertPracticeSessionActive(response);
  if (!response.ok) throw new Error("Could not load practice session");
  const detail = (await response.json()) as PracticeSessionDetail | null;
  if (detail?.id !== sessionId || (detail.completedAt !== null && typeof detail.completedAt !== "string")) {
    throw new Error("Invalid practice session detail");
  }
  return detail;
}

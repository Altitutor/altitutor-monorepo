import type { QuestionStemWithQuestions } from "@/features/question-engine/model/types";
import { assertPracticeSessionActive } from "@/lib/ucat/practice-sessions/practice-session-ended";

const READ_TIMEOUT_MS = 3_000;

type PracticeSessionDetail = {
  id: string;
  completedAt: string | null;
  stemsSnapshot?: QuestionStemWithQuestions[] | null;
};

export async function readPracticeSession(sessionId: string): Promise<PracticeSessionDetail> {
  const response = await fetch(`/api/ucat/practice-sessions/${sessionId}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  await assertPracticeSessionActive(response);
  if (!response.ok) throw new Error("Could not load practice session");
  const detail = (await response.json()) as PracticeSessionDetail | null;
  if (detail?.id !== sessionId || (detail.completedAt !== null && typeof detail.completedAt !== "string")) {
    throw new Error("Invalid practice session detail");
  }
  return detail;
}

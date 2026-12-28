import { captureException } from "@sentry/nextjs";
import { readPracticeSession } from "@/features/practice/api/read-practice-session";
import {
  rememberPracticeCompletion,
  type PracticeCompletionSnapshot,
} from "@/features/practice/lib/session-storage";
import {
  assertPracticeSessionActive,
  PracticeSessionEndedError,
} from "@/lib/ucat/practice-sessions/practice-session-ended";

type PracticeCompletionResponse = {
  success: true;
  earnedDiscount?: boolean;
  discountCents?: number;
};

export async function submitPracticeCompletion({
  sessionId,
  answers,
}: PracticeCompletionSnapshot & { sessionId: string }): Promise<PracticeCompletionResponse> {
  const snapshot = rememberPracticeCompletion(sessionId, { answers });
  try {
    const response = await fetch(`/api/ucat/practice-sessions/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ complete: true, answers: snapshot.answers }),
    });
    await assertPracticeSessionActive(response);
    if (response.ok) {
      const payload: PracticeCompletionResponse = await response.json();
      if (payload?.success === true) return payload;
    }
    throw new Error("Failed to complete practice session");
  } catch (error) {
    if (error instanceof PracticeSessionEndedError) throw error;
    // A committed write can lose its response. Check the same scoped attempt.
    const session = await readPracticeSession(sessionId).catch((readError: unknown) => {
      if (readError instanceof PracticeSessionEndedError) throw readError;
      return null;
    });
    if (session?.completedAt) {
      captureException(error);
      return { success: true };
    }
    throw error;
  }
}

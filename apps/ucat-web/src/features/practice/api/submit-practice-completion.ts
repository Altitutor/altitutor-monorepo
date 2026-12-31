import { captureException } from "@sentry/nextjs";
import { readPracticeSession } from "@/features/practice/api/read-practice-session";
import type { PracticeCompletionSnapshot } from "@/features/practice/lib/session-storage";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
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
  accountId,
  sessionId,
  answers,
}: PracticeCompletionSnapshot & { accountId: string; sessionId: string }): Promise<PracticeCompletionResponse> {
  // Mutations can wait behind earlier saves. Check the account again at dispatch.
  const { data, error } = await getSupabaseBrowserClient().auth.getSession();
  if (error || data.session?.user.id !== accountId) throw new Error("Practice account changed");
  try {
    const response = await fetch(`/api/ucat/practice-sessions/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-ucat-practice-account": accountId },
      body: JSON.stringify({ complete: true, answers }),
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
    const session = await readPracticeSession(sessionId, accountId).catch((readError: unknown) => {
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

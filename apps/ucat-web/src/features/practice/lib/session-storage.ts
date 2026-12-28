import type { QuestionAttemptBatchInput } from "@/lib/ucat/question-attempts/persist-question-attempt-batch";
import type { PracticeSelectionInput } from "@/features/practice/model/types";
import type { QuestionStemWithQuestions } from "@/features/question-engine/model/types";

export const PRACTICE_SESSION_KEY = "practice-session";
export const PENDING_PRACTICE_START_KEY = "pending-practice-start";
const LEGACY_PRACTICE_COMPLETION_KEY = "practice-completion:legacy";

export type PracticeReviewTiming = "afterEachStem" | "atEnd";

export type StudyPlanPracticeLink = {
  taskId: string;
  title: string;
  targetUnits: number | null;
};

export type PendingPracticeStart = {
  payload: PracticeSelectionInput & {
    unlimited?: boolean;
    reviewTiming: PracticeReviewTiming;
  };
  ucatSectionId: string;
  filterMeta?: PracticeSessionFilterMeta;
  studyPlan?: StudyPlanPracticeLink;
};

export type PracticeSessionFilterMeta = {
  sectionLabel?: string;
  categoryLabels?: string[];
  examTimePerQuestionSeconds?: number | null;
};

export type PracticeSessionData = (
  | {
      mode: "set";
      sessionId: string;
      stems: QuestionStemWithQuestions[];
      filters?: PracticeSelectionInput;
      filterMeta?: PracticeSessionFilterMeta;
      timePerQuestionSeconds: number | null;
      startedAtMs?: number;
      reviewTiming?: PracticeReviewTiming;
      studyPlan?: StudyPlanPracticeLink;
    }
  | {
      mode: "unlimited";
      sessionId: string;
      filters: PracticeSelectionInput;
      stems?: QuestionStemWithQuestions[];
      filterMeta?: PracticeSessionFilterMeta;
      timePerQuestionSeconds: number | null;
      startedAtMs?: number;
      reviewTiming?: PracticeReviewTiming;
      studyPlan?: StudyPlanPracticeLink;
    }
) & { accountId?: string };

export type PracticeCompletionSnapshot = {
  answers: Omit<QuestionAttemptBatchInput, "score">[];
};

type StoredPracticeSession = PracticeSessionData & {
  completionPending?: PracticeCompletionSnapshot | true;
};

type PendingPracticeCompletion = {
  sessionId: string;
  snapshot: PracticeCompletionSnapshot | null;
};

export function practiceCompletionKey(accountId: string) {
  return `practice-completion:${accountId}`;
}

function readStoredPracticeSession(): StoredPracticeSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PRACTICE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPracticeSession;
    if (
      parsed.mode === "set" &&
      parsed.sessionId &&
      Array.isArray(parsed.stems) &&
      parsed.stems.length > 0
    ) {
      return parsed;
    }
    if (
      parsed.mode === "unlimited" &&
      parsed.sessionId &&
      parsed.filters?.section
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function getPracticeSession(accountId?: string): PracticeSessionData | null {
  const stored = readStoredPracticeSession();
  if (!stored || (accountId && stored.accountId && stored.accountId !== accountId)) return null;
  delete stored.completionPending;
  return stored;
}

function readCompletion(key: string): PendingPracticeCompletion | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const record = JSON.parse(raw) as PendingPracticeCompletion | null;
    return record?.sessionId ? record : null;
  } catch {
    return null;
  }
}

function readLegacyLaunchCompletion(): PendingPracticeCompletion | null {
  const stored = readStoredPracticeSession();
  if (!stored?.completionPending) return null;
  const snapshot = stored.completionPending;
  return {
    sessionId: stored.sessionId,
    snapshot: snapshot !== true && Array.isArray(snapshot.answers) ? snapshot : null,
  };
}

function preserveLegacyLaunchCompletion() {
  const legacy = readLegacyLaunchCompletion();
  if (legacy) sessionStorage.setItem(LEGACY_PRACTICE_COMPLETION_KEY, JSON.stringify(legacy));
}

export function setPracticeSession(data: PracticeSessionData): void {
  if (typeof window === "undefined") return;
  try {
    preserveLegacyLaunchCompletion();
    sessionStorage.setItem(PRACTICE_SESSION_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota or other storage errors
  }
}

export function getPracticeCompletion(accountId: string) {
  return readCompletion(practiceCompletionKey(accountId));
}

export function getLegacyPracticeCompletionId() {
  return (readLegacyLaunchCompletion() ?? readCompletion(LEGACY_PRACTICE_COMPLETION_KEY))?.sessionId;
}

export function clearLegacyPracticeCompletion(sessionId: string) {
  try {
    if (readCompletion(LEGACY_PRACTICE_COMPLETION_KEY)?.sessionId === sessionId) {
      sessionStorage.removeItem(LEGACY_PRACTICE_COMPLETION_KEY);
    }
    if (readLegacyLaunchCompletion()?.sessionId === sessionId) {
      sessionStorage.setItem(PRACTICE_SESSION_KEY, JSON.stringify(getPracticeSession()));
    }
  } catch {
    // Storage may be unavailable.
  }
}

/** Requires an authoritative read that found this session under this account. */
export function adoptLegacyPracticeCompletion(accountId: string, sessionId: string) {
  const legacy = readLegacyLaunchCompletion() ?? readCompletion(LEGACY_PRACTICE_COMPLETION_KEY);
  if (legacy?.sessionId !== sessionId) return null;
  try {
    sessionStorage.setItem(practiceCompletionKey(accountId), JSON.stringify(legacy));
    clearLegacyPracticeCompletion(sessionId);
    return legacy;
  } catch {
    return null;
  }
}

export function rememberPracticeCompletion(
  accountId: string,
  sessionId: string,
  snapshot: PracticeCompletionSnapshot,
): PracticeCompletionSnapshot {
  const pending = getPracticeCompletion(accountId);
  if (pending?.sessionId === sessionId && pending.snapshot) return pending.snapshot;
  try {
    sessionStorage.setItem(practiceCompletionKey(accountId), JSON.stringify({ sessionId, snapshot }));
    const launch = getPracticeSession(accountId);
    if (launch?.sessionId === sessionId && !launch.accountId) {
      setPracticeSession({ ...launch, accountId });
    }
  } catch {
    // Keep the in-memory snapshot available for retry.
  }
  return snapshot;
}

export function clearPracticeCompletion(accountId: string, sessionId: string) {
  try {
    if (getPracticeCompletion(accountId)?.sessionId === sessionId) {
      sessionStorage.removeItem(practiceCompletionKey(accountId));
    }
  } catch {
    // Storage may be unavailable.
  }
}

export function updatePracticeSessionStems(
  sessionId: string,
  stems: QuestionStemWithQuestions[],
): void {
  const session = getPracticeSession();
  if (session?.sessionId === sessionId && session.mode === "unlimited") {
    setPracticeSession({ ...session, stems });
  }
}

export function clearPracticeSession(): void {
  if (typeof window === "undefined") return;
  try {
    preserveLegacyLaunchCompletion();
    sessionStorage.removeItem(PRACTICE_SESSION_KEY);
  } catch {
    // Ignore
  }
}

export function getPendingPracticeStart(): PendingPracticeStart | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PENDING_PRACTICE_START_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPracticeStart;
    if (!parsed.ucatSectionId || !parsed.payload?.section) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function setPendingPracticeStart(data: PendingPracticeStart): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(PENDING_PRACTICE_START_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota or other storage errors
  }
}

export function clearPendingPracticeStart(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(PENDING_PRACTICE_START_KEY);
  } catch {
    // Ignore
  }
}

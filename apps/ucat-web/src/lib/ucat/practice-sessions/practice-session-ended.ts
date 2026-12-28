export const PRACTICE_SESSION_ENDED_CODE = "PRACTICE_SESSION_ENDED" as const;

export const PRACTICE_SESSION_NOT_FOUND_CODE = "PRACTICE_SESSION_NOT_FOUND" as const;

export const PRACTICE_SESSION_ENDED_MESSAGE = "This practice session has ended";

export class PracticeSessionEndedError extends Error {
  readonly code = PRACTICE_SESSION_ENDED_CODE;

  constructor(readonly reason: "ended" | "missing" = "ended") {
    super(PRACTICE_SESSION_ENDED_MESSAGE);
    this.name = "PracticeSessionEndedError";
  }
}

export async function assertPracticeSessionActive(response: Response): Promise<void> {
  if (response.status !== 410) return;
  const body = (await response.json().catch(() => null)) as { code?: string } | null;
  if (body?.code === PRACTICE_SESSION_ENDED_CODE) {
    throw new PracticeSessionEndedError();
  }
}

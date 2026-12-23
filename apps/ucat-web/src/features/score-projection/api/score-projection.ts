import type { ScoreProjectionResponse } from "@/features/score-projection/types/score-projection";

class ScoreProjectionRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter: string | null,
  ) {
    super(message);
    this.name = "ScoreProjectionRequestError";
  }
}

export async function getScoreProjection(): Promise<ScoreProjectionResponse> {
  const res = await fetch("/api/ucat/score-projection");
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ScoreProjectionRequestError(
      err.error ?? "Failed to load score projection",
      res.status,
      res.headers.get("Retry-After"),
    );
  }
  return (await res.json()) as ScoreProjectionResponse;
}

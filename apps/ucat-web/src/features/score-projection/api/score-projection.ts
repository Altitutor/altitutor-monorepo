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
    const body: unknown = await res.json().catch(() => null);
    const message =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : "Failed to load score projection";
    throw new ScoreProjectionRequestError(
      message,
      res.status,
      res.headers.get("Retry-After"),
    );
  }
  return (await res.json()) as ScoreProjectionResponse;
}

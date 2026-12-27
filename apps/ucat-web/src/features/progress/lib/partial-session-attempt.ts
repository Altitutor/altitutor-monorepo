import type { ProgressAttemptRow } from "@/app/api/ucat/progress/attempts/route";

export function partialSessionAttemptHref(id: string): string {
  return `/progress/session-attempts/${id}`;
}

export function progressAttemptDate(attempt: ProgressAttemptRow): string {
  return attempt.completedAt ?? attempt.partialSession?.activityAt ?? attempt.attemptedAt;
}

export function partialSessionAttemptLabel(partial: NonNullable<ProgressAttemptRow["partialSession"]>): string {
  return `Partial · ${partial.answeredCount} answered`;
}

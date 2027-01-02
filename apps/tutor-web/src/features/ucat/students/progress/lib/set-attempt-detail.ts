import type { Tables } from '@altitutor/shared'
import { extractTextFromRichJson, type JsonLike } from '@/features/ucat/shared/lib/rich-text'
import {
  parseAttemptContentSnapshot, parsePlacementProjection, parseSelectedOptionId,
  resultForAttempt, snapshotToReviewQuestion, type AttemptReviewQuestion,
} from './attempt-content-snapshot'

export type SetAttemptQuestion = {
  questionNumber: number
  questionId: string
  stemIndex: number
  score: number | null
  timeSpentSeconds: number | null
  averageTimeSeconds: number | null
  averageTimeSampleSize: number
  timeBurdenSeconds: number | null
  difficulty: number | null
  questionTags: Array<{ name: string; description: string | null }>
  isFlagged: boolean
  answerScheme: AttemptReviewQuestion['answerScheme']
  result: 'correct' | 'partial' | 'incorrect' | 'not_attempted'
  categoryName: string | null
  categoryDescription: string | null
  questionStemCategoryId: string | null
  selectedOptionId: string | null
  answerSnapshot: Record<
    string,
    import('@altitutor/ucat-response-contract').PlacementValue
  > | null
}

export type SetAttemptDetailResponse = {
  id: string
  questionSetId: string
  questionSetName: string | null
  scorePoints: number | null
  totalPoints: number | null
  scaledScore: number | null
  timeTakenSeconds: number | null
  setTimeLimitSeconds: number | null
  examTimeLimitSeconds: number | null
  effectivePace: number | null
  studentSetSpeed: number | null
  studentExamSpeed: number | null
  attemptedAt: string
  completedAt: string | null
  questions: AttemptReviewQuestion[]
  questionAttempts: SetAttemptQuestion[]
}

export type RawSetAttempt = Pick<Tables<'student_question_set_attempts'>, 'id' | 'question_set_id' | 'attempted_at' | 'completed_at' | 'score_points' | 'total_points' | 'scaled_score' | 'time_taken_seconds' | 'set_time_limit_seconds' | 'set_time_limit_at_exam_speed_seconds' | 'effective_pace_multiplier' | 'student_set_speed' | 'student_exam_speed' | 'content_snapshot'> & { live_session_id: string | null }
export type RawSetQuestion = Pick<Tables<'student_question_attempts'>, 'question_id' | 'score' | 'time_spent_seconds' | 'answer_snapshot' | 'is_flagged' | 'attempted_at' | 'content_snapshot'>

function hasLiveAnswer(value: unknown): boolean {
  if (!value || typeof value !== 'object' || !('response' in value)) return true
  const response = value.response
  if (!response || typeof response !== 'object' || !('kind' in response)) return true
  if (response.kind === 'single_select' && 'selectedOptionId' in response) return typeof response.selectedOptionId === 'string'
  if (response.kind === 'placement' && 'placements' in response && response.placements && typeof response.placements === 'object') return Object.keys(response.placements).length > 0
  return true
}

export function buildSetAttemptDetail(attempt: RawSetAttempt, rows: RawSetQuestion[]): SetAttemptDetailResponse {
  const setSnapshot = (attempt.content_snapshot ?? {}) as {
    name?: unknown
    catalogName?: unknown
    stemIds?: string[]
  }
  const stemIds = Array.isArray(setSnapshot.stemIds) ? setSnapshot.stemIds : []
  const stemOrder = new Map(stemIds.map((id, index) => [id, index]))
  const ordered = (rows ?? [])
    .map((row) => ({
      row,
      snapshot: parseAttemptContentSnapshot(row.content_snapshot),
    }))
    .filter(
      (
        entry,
      ): entry is typeof entry & {
        snapshot: NonNullable<typeof entry.snapshot>
      } => entry.snapshot != null,
    )
    .sort(
      (a, b) =>
        (stemOrder.get(a.snapshot.stem.id) ?? Number.MAX_SAFE_INTEGER) -
          (stemOrder.get(b.snapshot.stem.id) ?? Number.MAX_SAFE_INTEGER) ||
        a.snapshot.question.index - b.snapshot.question.index ||
        a.row.attempted_at.localeCompare(b.row.attempted_at),
    )

  let currentStemId: string | null = null
  let stemIndex = 0
  const questionAttempts: SetAttemptQuestion[] = ordered.map(
    ({ row, snapshot }, index) => {
      if (snapshot.stem.id !== currentStemId) {
        currentStemId = snapshot.stem.id
        stemIndex += 1
      }
      const tags = (snapshot.question.tags ?? [])
        .filter((tag) => Boolean(tag.name))
        .map((tag) => ({
          name: tag.name ?? '',
          description: tag.description
            ? extractTextFromRichJson(tag.description as JsonLike) || null
            : null,
        }))
      return {
        questionNumber: index + 1,
        questionId: snapshot.question.id,
        stemIndex,
        score: row.score,
        timeSpentSeconds: row.time_spent_seconds,
        averageTimeSeconds: null,
        averageTimeSampleSize: 0,
        timeBurdenSeconds: snapshot.question.timeBurdenSeconds ?? null,
        difficulty: snapshot.question.difficulty ?? null,
        questionTags: tags,
        isFlagged: row.is_flagged,
        answerScheme: snapshot.question.answerScheme,
        result: resultForAttempt(
          row.score,
          snapshot.question.answerScheme,
          attempt.live_session_id === null || hasLiveAnswer(row.answer_snapshot),
        ),
        categoryName: snapshot.stem.categoryName ?? null,
        categoryDescription: snapshot.stem.categoryDescription
          ? extractTextFromRichJson(
              snapshot.stem.categoryDescription as JsonLike,
            ) || null
          : null,
        questionStemCategoryId: snapshot.stem.categoryId ?? null,
        selectedOptionId: parseSelectedOptionId(row.answer_snapshot),
        answerSnapshot: parsePlacementProjection(row.answer_snapshot),
      }
    },
  )

  const snapshotName = setSnapshot.name ? extractTextFromRichJson(setSnapshot.name as JsonLike) : ''
  const questionSetName = snapshotName || (attempt.live_session_id !== null && typeof setSnapshot.catalogName === 'string' ? setSnapshot.catalogName : null)
  const timeTakenSeconds = attempt.time_taken_seconds
  const setTimeLimitSeconds = attempt.set_time_limit_seconds
  const examTimeLimitSeconds = attempt.set_time_limit_at_exam_speed_seconds
  let studentSetSpeed = attempt.student_set_speed
  let studentExamSpeed = attempt.student_exam_speed
  if (timeTakenSeconds != null && timeTakenSeconds > 0) {
    studentSetSpeed ??=
      setTimeLimitSeconds != null && setTimeLimitSeconds > 0
        ? setTimeLimitSeconds / timeTakenSeconds
        : null
    studentExamSpeed ??=
      examTimeLimitSeconds != null && examTimeLimitSeconds > 0
        ? examTimeLimitSeconds / timeTakenSeconds
        : null
  }

  const response: SetAttemptDetailResponse = {
    id: attempt.id,
    questionSetId: attempt.question_set_id,
    questionSetName,
    scorePoints: attempt.score_points,
    totalPoints: attempt.total_points,
    scaledScore: attempt.scaled_score,
    timeTakenSeconds,
    setTimeLimitSeconds,
    examTimeLimitSeconds,
    effectivePace: attempt.effective_pace_multiplier,
    studentSetSpeed,
    studentExamSpeed,
    attemptedAt: attempt.attempted_at,
    completedAt: attempt.completed_at,
    questions: ordered.map(({ snapshot }, index) =>
      snapshotToReviewQuestion(snapshot, index + 1, attempt.question_set_id),
    ),
    questionAttempts,
  }

  return response
}

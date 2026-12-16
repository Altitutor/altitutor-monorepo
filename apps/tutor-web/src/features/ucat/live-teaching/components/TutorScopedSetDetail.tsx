'use client'

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@altitutor/ui'
import { getAnswerSchemeMaximum } from '@altitutor/ucat-response-contract'
import type { SetAttemptDetailResponse } from '@/features/ucat/students/progress/lib/set-attempt-detail'
import { AttemptQuestionNavigator, AttemptQuestionReview, AttemptScoreCard, AttemptTimingCard, type CategoryBreakdown } from '@/features/ucat/students/progress/components/attempt-review-ui'

export function TutorScopedSetDetail({ sessionId, studentId, attemptId, onBack }: { sessionId: string; studentId: string; attemptId: string; onBack: () => void }) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const attempt = useQuery({
    queryKey: ['ucat', 'live-session', sessionId, 'student-set-detail', studentId, attemptId], retry: false,
    queryFn: async () => {
      const query = new URLSearchParams({ studentId, attemptId })
      const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/student-set-detail?${query}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load this attempt.')
      return await response.json() as SetAttemptDetailResponse
    },
  })
  const categoryBreakdown = useMemo(() => {
    const categories = new Map<string, CategoryBreakdown>()
    for (const question of attempt.data?.questionAttempts ?? []) {
      const name = question.categoryName ?? 'Uncategorized'
      const category = categories.get(name) ?? { name, score: 0, total: 0 }
      category.score += question.score ?? 0
      category.total += question.answerScheme ? getAnswerSchemeMaximum(question.answerScheme) : 1
      categories.set(name, category)
    }
    return [...categories.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [attempt.data])
  return <div className="space-y-4"><Button type="button" variant="outline" onClick={onBack}>Back to section progress</Button>
    {attempt.isPending ? <p role="status">Loading attempt…</p> : attempt.isError ? <p role="alert">{attempt.error.message}</p> : <>
      <h3 className="text-lg font-semibold">{attempt.data.questionSetName ?? 'Set attempt'}</h3>
      <div className="grid gap-4 lg:grid-cols-2"><AttemptScoreCard points={attempt.data.scorePoints ?? 0} total={attempt.data.totalPoints ?? 0} scaledScore={attempt.data.scaledScore} categoryBreakdown={categoryBreakdown} /><AttemptTimingCard scope="set" timing={{ timeTakenSeconds: attempt.data.timeTakenSeconds, timeLimitSeconds: attempt.data.setTimeLimitSeconds, examTimeLimitSeconds: attempt.data.examTimeLimitSeconds, effectivePace: attempt.data.effectivePace, studentSpeed: attempt.data.studentSetSpeed, studentExamSpeed: attempt.data.studentExamSpeed }} /></div>
      <AttemptQuestionNavigator attempts={attempt.data.questionAttempts} selectedIndex={selectedIndex} onSelect={setSelectedIndex} />
      <AttemptQuestionReview questions={attempt.data.questions} attempts={attempt.data.questionAttempts} selectedIndex={selectedIndex} onSelect={setSelectedIndex} />
    </>}
  </div>
}

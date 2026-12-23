'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@altitutor/ui'
import { z } from 'zod'
import { StudentScoreProgress } from '@/features/ucat/students/progress/components/student-score-progress'
import { StudentReviewActivity } from '@/features/ucat/students/progress/components/student-review-activity'
import { SectionProgressCards } from '@/features/ucat/students/progress/components/section-progress-cards'
import { StudentSectionProgressHero } from '@/features/ucat/students/progress/components/student-section-progress-hero'
import { StudentAttemptHistoryExplorer } from '@/features/ucat/students/progress/components/student-attempt-history-explorer'
import { TutorScopedSetDetail } from './TutorScopedSetDetail'
import { computeEma } from '@/features/ucat/students/progress/lib/progress-ema'
import { calculateRecentWeightedMockScore } from '@/features/ucat/students/progress/lib/mock-progress-insights'

const scopedProgressSchema = z.object({
  sectionSummaries: z.array(z.object({
    section: z.object({ sectionId: z.string(), sectionName: z.string(), sectionNumber: z.number(), correctScore: z.number(), maxScore: z.number(), percentage: z.number() }),
    categoryProgress: z.array(z.object({ categoryId: z.string(), categoryName: z.string(), correctScore: z.number(), maxScore: z.number(), percentage: z.number() })),
  })),
  setAttempts: z.array(z.object({ id: z.string(), attemptedAt: z.string(), completedAt: z.string().nullable(), questionSetId: z.string(), questionSetName: z.string().nullable(), studentUcatMockAttemptId: z.string().nullable(), liveSessionId: z.string().nullable(), wasTimed: z.boolean().nullable(), scaledScore: z.number().nullable(), sectionId: z.string().nullable(), scorePoints: z.number().nullable(), totalPoints: z.number().nullable(), timeTakenSeconds: z.number().nullable(), setTimeLimitSeconds: z.number().nullable(), effectivePace: z.number().nullable(), studentSetSpeed: z.number().nullable(), studentExamSpeed: z.number().nullable(), reviewCompletedAt: z.string().nullable() })),
  practiceAttempts: z.array(z.object({ id: z.string(), attemptedAt: z.string(), completedAt: z.string().nullable(), ucatSectionId: z.string(), sectionName: z.string(), scorePoints: z.number().nullable(), totalPoints: z.number().nullable(), questionCount: z.number().nullable(), timeTakenSeconds: z.number().nullable(), unlimited: z.boolean(), reviewCompletedAt: z.string().nullable() })),
  questionAttempts: z.array(z.object({ attemptedAt: z.string() })),
  mockAttempts: z.array(z.object({ attemptedAt: z.string(), completedAt: z.string().nullable(), scaledScore: z.number().nullable() })),
  projectionSnapshots: z.array(z.object({ date: z.string(), confidence: z.enum(['low', 'medium', 'high']).nullable(), sectionEstimates: z.record(z.string(), z.number()) })),
})

async function loadProgress(sessionId: string, studentId: string) {
  const response = await fetch(`/api/ucat/live-sessions/${encodeURIComponent(sessionId)}/student-progress?studentId=${encodeURIComponent(studentId)}`, { cache: 'no-store' })
  if (!response.ok) throw new Error('Student progress is unavailable for this session.')
  return scopedProgressSchema.parse(await response.json())
}

export function TutorStudentProgress({ sessionId, studentId, studentName }: { sessionId: string; studentId: string; studentName: string }) {
  const [sectionId, setSectionId] = useState<string | null>(null)
  const [attemptId, setAttemptId] = useState<string | null>(null)
  const progress = useQuery({ queryKey: ['ucat', 'live-session', sessionId, 'student-progress', studentId], queryFn: () => loadProgress(sessionId, studentId), retry: false, gcTime: 0 })
  if (progress.isLoading) return <p role="status">Loading overall progress…</p>
  if (progress.isError) return <p role="alert">Could not load overall progress. {progress.error.message}</p>
  if (!progress.data) return <p>No overall progress is available.</p>
  const { sectionSummaries, questionAttempts, mockAttempts, projectionSnapshots } = progress.data
  const setAttempts = progress.data.setAttempts.map((attempt) => ({ ...attempt, wasTimed: attempt.wasTimed ?? false }))
  const sectionProgress = sectionSummaries.map(({ section }) => {
    const scores = setAttempts.filter((attempt) => attempt.sectionId === section.sectionId && !attempt.studentUcatMockAttemptId && attempt.scaledScore !== null)
      .sort((a, b) => (a.completedAt ?? a.attemptedAt).localeCompare(b.completedAt ?? b.attemptedAt))
      .map((attempt) => attempt.scaledScore as number)
    return { ...section, averageScaledScore: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null, weightedAverageScaledScore: computeEma(scores) }
  })
  const selected = sectionSummaries.find(({ section }) => section.sectionId === sectionId)
  if (selected && attemptId) return <TutorScopedSetDetail sessionId={sessionId} studentId={studentId} attemptId={attemptId} onBack={() => setAttemptId(null)} />
  if (selected) {
    const history = projectionSnapshots.flatMap((snapshot) => {
      const value = snapshot.sectionEstimates[selected.section.sectionId]
      return value === undefined ? [] : [{ date: snapshot.date, value }]
    })
    const latest = projectionSnapshots.at(-1)
    return <div className="space-y-4"><Button variant="outline" onClick={() => setSectionId(null)}>Back to overall progress</Button><StudentSectionProgressHero sectionName={selected.section.sectionName} score={latest?.sectionEstimates[selected.section.sectionId] ?? null} confidence={latest?.confidence ?? null} projectionHistory={history} percentage={selected.section.percentage} attempts={setAttempts.filter((attempt) => attempt.sectionId === selected.section.sectionId)} categories={selected.categoryProgress} /><p>{selected.section.correctScore} / {selected.section.maxScore} points · {selected.section.percentage}% accuracy</p><h4 className="font-medium">Category progress</h4>{selected.categoryProgress.length ? <ul className="space-y-2">{selected.categoryProgress.map((category) => <li key={category.categoryId} className="rounded-lg border p-3">{category.categoryName}: {category.correctScore} / {category.maxScore} points · {category.percentage}%</li>)}</ul> : <p>No completed question progress yet.</p>}<StudentAttemptHistoryExplorer source="practice" title="Practice sessions" description="Accuracy and activity across completed practice sessions." attempts={progress.data.practiceAttempts.filter((attempt) => attempt.ucatSectionId === selected.section.sectionId)} /><StudentAttemptHistoryExplorer source="set" title="Set attempts" description="Scaled score, accuracy and timing across completed sets." attempts={setAttempts.filter((attempt) => attempt.sectionId === selected.section.sectionId && !attempt.studentUcatMockAttemptId)} onSelectSet={setAttemptId} /></div>
  }
  const data = { sectionProgress, setAttempts, questionAttempts }
  return <div className="space-y-5">
    <StudentScoreProgress data={data} studentName={studentName} />
    <div className="grid gap-5 lg:grid-cols-2"><StudentReviewActivity data={data} /><section aria-label="Sections"><SectionProgressCards sections={sectionProgress} onSelectSection={(section) => setSectionId(section.sectionId)} mode="all_time" timeFrameDays="30" mockRecentWeightedAverage={calculateRecentWeightedMockScore(mockAttempts)} /></section></div>
  </div>
}

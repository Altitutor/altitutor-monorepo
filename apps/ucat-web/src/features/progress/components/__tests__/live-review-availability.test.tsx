/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AttemptHistoryExplorer } from '../attempt-history-explorer'
import { SetAttemptsCard } from '../set-attempts-card'
import { MockAttemptsCard } from '../mock-attempts-card'
import { DashboardRecentAttemptsCard } from '@/features/dashboard/components/dashboard-recent-attempts-card'
import type { ProgressAttemptRow, ProgressAttemptsResponse } from '@/app/api/ucat/progress/attempts/route'
import completedAttempt from './completed-session-attempt.json'
import completedMock from './completed-session-mock.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let mockAttempts: ProgressAttemptsResponse
jest.mock('../../hooks/use-progress-attempts', () => ({ useProgressAttempts: () => ({ data: mockAttempts, isFetching: false, isLoading: false, isError: false }) }))
jest.mock('../../hooks/use-progress-series', () => ({ useProgressSeries: () => ({ data: { points: [] } }) }))
jest.mock('../progress-graph', () => ({ ProgressGraph: () => <div>Attempt graph</div> }))
jest.mock('@/features/content-ratings/components/content-rating-controls', () => ({ ContentRatingControls: () => null }))
let container: HTMLDivElement
let root: Root
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

it('DEV-598 keeps the score but no review link for a live attempt until End, then restores it', async () => {
  const attempt = { ...completedAttempt.attempts[0], reviewAvailable: false } as ProgressAttemptRow
  const render = async (current: ProgressAttemptRow) => act(async () => root.render(<AttemptHistoryExplorer source="set" title="Set attempts" defaultMetric="scaled_score" metricOptions={[{ value: 'scaled_score', label: 'Scaled score' }]} previewData={{ series: [], attempts: [current] }} />))
  await render(attempt)
  expect(container.textContent).toContain('310')
  expect(container.textContent).toContain('Session')
  expect(container.textContent).toContain('Review available after the session ends')
  expect(container.querySelector(`a[href*="${attempt.id}"]`)).toBeNull()
  const viewAll = [...container.querySelectorAll('button')].find((button) => button.textContent === 'View all attempts')
  await act(async () => viewAll?.click())
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('Review available after the session ends')
  expect(dialog?.querySelector(`a[href*="${attempt.id}"]`)).toBeNull()
  await render({ ...attempt, reviewAvailable: true })
  expect(document.querySelector(`a[href*="${attempt.id}"]`)).not.toBeNull()
})

it('DEV-598 does not offer an unavailable review in the set table or dashboard', async () => {
  mockAttempts = { ...completedAttempt, attempts: [{ ...completedAttempt.attempts[0], reviewAvailable: false } as ProgressAttemptRow] }
  const id = completedAttempt.attempts[0].id
  await act(async () => root.render(<SetAttemptsCard />))
  expect(container.textContent).toContain('Review available after the session ends')
  expect(container.querySelector(`a[href*="${id}"]`)).toBeNull()
  await act(async () => root.render(<DashboardRecentAttemptsCard />))
  expect(container.textContent).toContain('Review available after the session ends')
  expect(container.querySelector(`a[href*="${id}"]`)).toBeNull()
  mockAttempts = { ...completedMock, attempts: [{ ...completedMock.attempts[0], reviewAvailable: false } as ProgressAttemptRow] }
  await act(async () => root.render(<MockAttemptsCard summary={{ averageScaledScore: 910, attemptCount: 1, unreviewedAttemptCount: 1, totalPublicMocks: 1, sections: [] }} />))
  expect(container.textContent).toContain('Review available after the session ends')
  expect(container.querySelector(`a[href*="${completedMock.attempts[0].id}"]`)).toBeNull()
})

it('DEV-686 lists partial work after moving on and opens review after End', async () => {
  const attempt = {
    ...completedAttempt.attempts[0],
    completedAt: null,
    scorePoints: null,
    totalPoints: null,
    scaledScore: null,
    reviewAvailable: true,
    partialSession: { answeredCount: 2, activityAt: '2026-12-29T01:00:00Z' },
  } as ProgressAttemptRow
  const render = (reviewAvailable: boolean) => act(async () => root.render(<AttemptHistoryExplorer
    source="set"
    title="Set attempts"
    defaultMetric="scaled_score"
    metricOptions={[{ value: 'scaled_score', label: 'Scaled score' }]}
    previewData={{ series: [], attempts: [{ ...attempt, reviewAvailable }] }}
  />))
  await render(false)
  expect(container.textContent).toContain('Partial · 2 answered')
  expect(container.textContent).toContain('Review available after the session ends')
  expect(container.querySelector(`a[href="/progress/session-attempts/${attempt.id}"]`)).toBeNull()
  await render(true)
  const review = container.querySelector(`a[href="/progress/session-attempts/${attempt.id}"]`)
  expect(review?.textContent).toContain(completedAttempt.attempts[0].questionSetName)
  expect(review?.textContent).toContain('Partial · 2 answered')
  expect(review?.textContent).not.toContain('310')
  expect(container.textContent).toContain('View all attempts')
})

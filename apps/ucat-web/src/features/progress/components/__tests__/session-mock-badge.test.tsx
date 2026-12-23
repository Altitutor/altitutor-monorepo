/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MockAttemptsCard } from '../mock-attempts-card'
import { AttemptHistoryExplorer } from '../attempt-history-explorer'
import type { ProgressAttemptRow } from '@/app/api/ucat/progress/attempts/route'
import completedMock from './completed-session-mock.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
jest.mock('../../hooks/use-progress-attempts', () => ({ useProgressAttempts: () => ({ data: completedMock, isFetching: false }) }))
jest.mock('../../hooks/use-progress-series', () => ({ useProgressSeries: () => ({ data: { points: [] } }) }))
jest.mock('../progress-graph', () => ({ ProgressGraph: () => <div>Mock graph</div> }))
jest.mock('@/features/content-ratings/components/content-rating-controls', () => ({ ContentRatingControls: () => null }))

it('DEV-598 marks the completed session mock in the ordinary mock Progress list', async () => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => root.render(<MockAttemptsCard summary={{ averageScaledScore: 910, attemptCount: 1, unreviewedAttemptCount: 1, totalPublicMocks: 1, sections: [] }} />))
  const row = [...container.querySelectorAll('tbody tr')].find((element) => element.textContent?.includes('Mock 1'))
  expect(row?.textContent).toContain('Session')
  expect(row?.textContent).toContain('910')
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
  await act(async () => root.unmount())
  container.remove()
})

it('DEV-598 marks completed session mocks in the general attempt history', async () => {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => root.render(<AttemptHistoryExplorer source="mock" title="Mock attempts" defaultMetric="scaled_score" metricOptions={[{ value: 'scaled_score', label: 'Scaled score' }]} previewData={{ series: [], attempts: completedMock.attempts.map((attempt) => ({ ...attempt, source: 'mock', reviewAvailable: true } as ProgressAttemptRow)) }} />))
  expect(container.textContent).toContain('Mock 1')
  expect(container.textContent).toContain('Session')
  await act(async () => root.unmount())
  container.remove()
})

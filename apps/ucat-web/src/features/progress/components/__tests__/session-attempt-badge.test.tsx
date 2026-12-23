/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SetAttemptsCard } from '../set-attempts-card'
import { AttemptHistoryExplorer } from '../attempt-history-explorer'
import type { ProgressAttemptRow } from '@/app/api/ucat/progress/attempts/route'
import completedAttempt from './completed-session-attempt.json'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
jest.mock('../../hooks/use-progress-attempts', () => ({ useProgressAttempts: () => ({ data: completedAttempt, isFetching: false }) }))
jest.mock('../../hooks/use-progress-series', () => ({ useProgressSeries: () => ({ data: { points: [] } }) }))
jest.mock('../progress-graph', () => ({ ProgressGraph: () => <div>Attempt graph</div> }))
let container: HTMLDivElement
let root: Root
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container) })
afterEach(async () => { await act(async () => root.unmount()); container.remove() })

it('DEV-598 marks a completed session attempt in the ordinary Progress set list', async () => {
  await act(async () => root.render(<SetAttemptsCard />))
  const row = [...container.querySelectorAll('tbody tr')].find((element) => element.textContent?.includes('Verbal Reasoning Full Set 1'))
  expect(row).toBeDefined()
  expect(row?.textContent).toContain('Session')
  expect(row?.textContent).toContain('310')
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
})

it('DEV-598 keeps the Session badge beside the attempt in Progress history', async () => {
  await act(async () => root.render(<AttemptHistoryExplorer source="set" title="Set attempts" defaultMetric="scaled_score" metricOptions={[{ value: 'scaled_score', label: 'Scaled score' }]} previewData={{ series: [], attempts: completedAttempt.attempts.map((attempt) => ({ ...attempt, source: 'set', reviewAvailable: true } as ProgressAttemptRow)) }} />))
  const recentLabel = [...container.querySelectorAll('*')].find((element) => element.textContent === 'Session')
  expect(recentLabel).toBeDefined()
  expect(container.textContent).toContain('Verbal Reasoning Full Set 1')
  const viewAll = [...container.querySelectorAll('button')].find((button) => button.textContent === 'View all attempts')
  await act(async () => viewAll?.click())
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('Verbal Reasoning Full Set 1')
  expect(dialog?.textContent).toContain('Session')
})

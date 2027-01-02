/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { StudentLiveModule } from '../student-live-module'

jest.mock('../student-live-set', () => ({ StudentLiveSet: () => null }))

it('DEV-598 omits the worked-solution notice while the adjacent Lesson text remains withheld', () => {
  const sessionId = '50000000-0000-0000-0000-000000000005'
  const blockId = 'a5980000-0000-4000-8000-000000000008'
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  client.setQueryData(['ucat', 'live-session', sessionId, 'module', blockId], {
    title: 'Reading comprehension foundations',
    description: null,
    activityCount: 0,
    completeCount: 0,
    completion: null,
    blocks: [
      { id: 'a5980000-0000-4000-8000-000000000101', block_type: 'question', content: null, skill_trainer_id: null, question_id: 'b5980000-0000-4000-8000-000000000001', question_stem_id: null },
      { id: 'a5980000-0000-4000-8000-000000000102', block_type: 'text', content: null, skill_trainer_id: null, question_id: null, question_stem_id: null },
    ],
  })
  render(<QueryClientProvider client={client}><StudentLiveModule sessionId={sessionId} blockId={blockId} /></QueryClientProvider>)
  expect(screen.getByRole('heading', { name: 'Reading comprehension foundations' })).toBeTruthy()
  expect(screen.queryByText('Worked solutions are unavailable during the live session.')).toBeNull()
})

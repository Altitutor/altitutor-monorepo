import { fireEvent, render, screen } from '@testing-library/react'
import { LiveConceptTrainer } from '../live-concept-trainer'

it('DEV-598 allows neutral passage selection without revealing hidden concept targets', () => {
  const onSelect = jest.fn()
  const onSkip = jest.fn()
  const content = { passage: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The river is wide. The river is deep.' }] }] }, concept: 'waterway', occurrences: [] }
  render(<LiveConceptTrainer content={content} disabled={false} onSelect={onSelect} onSkip={onSkip} />)
  const buttons = screen.getAllByRole('button', { name: 'river' })
  expect(buttons).toHaveLength(2)
  expect(buttons[0]).not.toBeDisabled()
  expect(buttons[1]).not.toBeDisabled()
  fireEvent.click(buttons[1])
  expect(onSelect).toHaveBeenCalledWith(23)
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
  expect(onSkip).toHaveBeenCalledTimes(1)
})

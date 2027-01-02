/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { UcatSkillTrainerKey } from '@altitutor/shared'
import { TrainerAnswers } from '../TrainerAnswers'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const passage = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The climate in London is mild. Many discuss climate policy each year.' }] }] }

it('DEV-598 gives the tutor the current trainer item answers for all six trainer kinds', async () => {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  const cases: Array<{ key: UcatSkillTrainerKey; content: Record<string, unknown>; expected: string; marked?: string[] }> = [
    { key: 'mental_maths', content: { expression: '17 + 8', answer: 25 }, expected: '25' },
    { key: 'calculator_maths', content: { expression: '144 ÷ 12', answer: 12 }, expected: '12' },
    { key: 'quick_syllogism', content: { statement: 'All mammals breathe air. Whales are mammals.', answer: false }, expected: 'No' },
    { key: 'numpad_speed', content: { button_sequence: ['7', '+', '3'] }, expected: '7 + 3' },
    { key: 'find_word', content: { passage, keywords: [{ id: 'kw1', text: 'climate' }] }, expected: 'The climate in London', marked: ['climate', 'climate'] },
    { key: 'find_concept', content: { passage, concept: 'climate', occurrences: [{ start: 4, end: 11 }, { start: 44, end: 51 }] }, expected: 'The climate in London', marked: ['climate', 'climate'] },
  ]
  try {
    for (const item of cases) {
      await act(async () => root.render(<TrainerAnswers trainerKey={item.key} content={item.content} />))
      expect(container.querySelector('summary')?.textContent).toBe('Answers')
      expect(container.querySelector('details')?.open).toBe(false)
      expect(container.textContent).toContain(item.expected)
      if (item.marked) expect(Array.from(container.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual(item.marked)
    }
    await act(async () => root.render(<TrainerAnswers trainerKey="mental_maths" content={{ expression: '17 + 8' }} />))
    expect(container.textContent).toContain('Answer unavailable.')
    expect(container.textContent).not.toContain('25')
  } finally { await act(async () => root.unmount()); container.remove() }
})

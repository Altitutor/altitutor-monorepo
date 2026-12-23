/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { SkillTrainerItemPreview } from '@altitutor/ui'
import type { UcatSkillTrainerKey } from '@altitutor/shared'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('DEV-598 identifies the presented content regions for each trainer kind', async () => {
  const passage = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The climate in London is mild. Many discuss climate policy each year.' }] }] }
  const cases: Array<{ key: UcatSkillTrainerKey; content: Record<string, unknown>; region: string; text: string }> = [
    { key: 'find_word', content: { passage, keywords: [{ id: 'kw1', text: 'climate' }] }, region: 'Stem', text: 'The climate in London' },
    { key: 'find_concept', content: { passage, concept: 'climate', occurrences: [{ start: 4, end: 11 }, { start: 44, end: 51 }] }, region: 'Stem', text: 'The climate in London' },
    { key: 'quick_syllogism', content: { statement: 'All mammals breathe air. Whales are mammals.', answer: true }, region: 'Prompt', text: 'All mammals breathe air' },
    { key: 'mental_maths', content: { expression: '17 + 8', answer: 25 }, region: 'Prompt', text: '17 + 8' },
    { key: 'calculator_maths', content: { expression: '144 ÷ 12', answer: 12 }, region: 'Prompt', text: '144 ÷ 12' },
    { key: 'numpad_speed', content: { label: '7 + 3', button_sequence: ['7', '+', '3'] }, region: 'Prompt', text: '7+3' },
  ]
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  try {
    for (const item of cases) {
      await act(async () => root.render(<SkillTrainerItemPreview trainerKey={item.key} content={item.content} contentKey={item.key} renderInkRegion={(name, content) => <div data-region={name}>{content}</div>} />))
      const region = container.querySelector(`[data-region="${item.region}"]`)
      expect(region?.textContent).toContain(item.text)
      if (item.key === 'find_word') expect(container.querySelector('[data-region="Option:kw1"]')?.textContent).toContain('climate')
    }
  } finally { await act(async () => root.unmount()); container.remove() }
})

/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react'
import { UcatLearningModuleLessonPreview } from '../UcatLearningModuleLessonPreview'
import type { DraftBlock } from '../../lib/learning-module-editor-types'

const blocks: DraftBlock[] = [{
  id: 'f2000000-0000-4000-8000-000000000002', clientId: 'f2000000-0000-4000-8000-000000000002', block_type: 'text', require_completion_before_next: false,
  content: { body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Read the passage before choosing an answer.' }] }] } },
  question_stem_id: null, question_id: null, file_id: null, skill_trainer_id: null,
}]

it('DEV-598 shows lesson content without catalog navigation or contents sidebar during live teaching', () => {
  render(<UcatLearningModuleLessonPreview title="Reading comprehension foundations" description="Read with purpose" blocks={blocks} live />)
  expect(screen.getByRole('heading', { name: 'Reading comprehension foundations' })).toBeTruthy()
  expect(screen.getByText('Read the passage before choosing an answer.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'All modules' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Contents' })).toBeNull()
})

it('DEV-598 keeps catalog navigation and the contents sidebar in the ordinary lesson preview', () => {
  render(<UcatLearningModuleLessonPreview title="Reading comprehension foundations" description="Read with purpose" blocks={blocks} />)
  expect(screen.getByRole('button', { name: 'All modules' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Contents' })).toBeTruthy()
})
